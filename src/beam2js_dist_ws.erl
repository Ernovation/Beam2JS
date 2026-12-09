-module(beam2js_dist_ws).
-behaviour(cowboy_websocket).

-export([init/2, websocket_init/1, websocket_handle/2, websocket_info/2, terminate/3]).

-define(VERSION, 1).
-define(MAX_FRAME_SIZE, 1048576).
-define(MAX_APPLICATION_MESSAGE_SIZE, 65536).
-define(DEFAULT_MAX_TERM_DEPTH, 64).
-define(RATE_WINDOW_MS, 60000).
-define(ADMISSION_TIMEOUT_MS, 30000).

init(Req, #{websocket_plugin := Plugin} = State)
        when is_atom(Plugin), Plugin =/= undefined ->
    Broker = maps:get(broker, State),
    case beam2js_dist_broker:open_connection(Broker, self()) of
        ok -> init_plugin(Req, Plugin, State#{connection_reserved => true});
        {error, connection_limit} ->
            reject_upgrade(Req, 503, <<"distribution capacity reached">>, State);
        {error, Reason} ->
            logger:error("Unable to reserve distribution connection: ~p", [Reason]),
            reject_upgrade(Req, 503, <<"distribution unavailable">>, State)
    end;
init(Req, State) ->
    reject_upgrade(Req, 503, <<"distribution plugin required">>, State).

init_plugin(Req, Plugin, State) ->
    PluginOptions = maps:get(websocket_plugin_options, State, #{}),
    case Plugin:init(Req, PluginOptions) of
        {ok, PluginState} ->
            Node = binary:encode_hex(crypto:strong_rand_bytes(16), lowercase),
            AdmissionTimer = erlang:send_after(?ADMISSION_TIMEOUT_MS, self(),
                                               admission_timeout),
            RateState = State#{node => undefined, node_id => Node,
                               plugin_state => PluginState,
                               admission_timer => AdmissionTimer,
                               rate_window_started => erlang:monotonic_time(millisecond),
                               rate_message_count => 0, rate_byte_count => 0},
            {cowboy_websocket, Req, RateState,
             #{max_frame_size => ?MAX_FRAME_SIZE, idle_timeout => 120000}};
        {error, Reason} ->
            beam2js_dist_broker:disconnect(maps:get(broker, State), self()),
            logger:warning("Distribution WebSocket plugin initialization failed: ~p", [Reason]),
            reject_upgrade(Req, 503, <<"distribution plugin unavailable">>, State);
        _ ->
            beam2js_dist_broker:disconnect(maps:get(broker, State), self()),
            logger:error("Distribution WebSocket plugin returned an invalid init result"),
            reject_upgrade(Req, 503, <<"distribution plugin unavailable">>, State)
    end.

websocket_init(#{node_id := Node} = State) ->
    Challenge = #{<<"type">> => <<"challenge">>,
                  <<"version">> => ?VERSION, <<"node">> => Node,
                  <<"max_term_depth">> =>
                      maps:get(max_distribution_term_depth, State, ?DEFAULT_MAX_TERM_DEPTH)},
    {[{text, encode_json(Challenge)}], State}.

websocket_handle(Frame, State) ->
    case allow_frame(Frame, State) of
        {ok, RateState} -> websocket_handle_allowed(Frame, RateState);
        {error, RateState} -> protocol_error(rate_limited, RateState)
    end.

websocket_handle_allowed(Frame,
                         #{websocket_plugin := Plugin, plugin_state := PluginState} = State) ->
    case plugin_message(Frame, State) of
        {ok, Message, FrameState} ->
            Decision = Plugin:handle_message(Message, PluginState),
            handle_plugin_decision(Decision, Frame, FrameState);
        {error, Reason} -> protocol_error(Reason, State)
    end;
websocket_handle_allowed(_Frame, State) ->
    protocol_error(admission_required, State).

plugin_message({text, Data}, #{node := undefined, node_id := NodeId} = State) ->
    case decode_json(Data) of
        {ok, #{<<"type">> := <<"application_message">>, <<"version">> := ?VERSION,
               <<"node">> := Node, <<"from">> := From, <<"term">> := Encoded}}
                when Node =:= NodeId, is_binary(Encoded), byte_size(Encoded) =< 87384 ->
            MaxTermDepth = maps:get(max_distribution_term_depth, State,
                                    ?DEFAULT_MAX_TERM_DEPTH),
            case decode_application_term(Encoded, MaxTermDepth) of
                {ok, Term} ->
                    case {valid_application_term(Term, 0, MaxTermDepth),
                          decode_client_pid(From, NodeId)} of
                        {true, {ok, ClientPid}} ->
                            {ok, {application_request, ClientPid, Term}, State};
                        _ -> {error, invalid_application_message}
                    end;
                error -> {error, invalid_application_message}
            end;
        _ -> {error, invalid_application_message}
    end;
plugin_message(_Frame, #{node := undefined}) ->
    {error, admission_required};
plugin_message(Frame, State) ->
    {ok, Frame, State}.

handle_plugin_decision({send, To, ReplyTerm, NewPluginState}, _Frame,
                       #{node := undefined, node_id := NodeId} = State) ->
    MaxTermDepth = maps:get(max_distribution_term_depth, State, ?DEFAULT_MAX_TERM_DEPTH),
    case application_message_frame(To, ReplyTerm, NodeId, MaxTermDepth) of
        {ok, Response} ->
            {[{text, encode_json(Response)}], State#{plugin_state := NewPluginState}};
        error -> protocol_error(invalid_plugin_response, State)
    end;
handle_plugin_decision({accept, To, ReplyTerm, NewPluginState}, _Frame,
                       #{node := undefined, node_id := NodeId, broker := Broker} = State) ->
    MaxTermDepth = maps:get(max_distribution_term_depth, State, ?DEFAULT_MAX_TERM_DEPTH),
    case application_message_frame(To, ReplyTerm, NodeId, MaxTermDepth) of
        {ok, Response} ->
            case beam2js_dist_broker:connect(Broker, self(), NodeId) of
                {ok, NodeId} ->
                    Welcome = #{<<"type">> => <<"welcome">>,
                                <<"version">> => ?VERSION, <<"node">> => NodeId},
                    {[{text, encode_json(Welcome)}, {text, encode_json(Response)}],
                     cancel_admission_timer(State#{node := NodeId,
                                                    plugin_state := NewPluginState})};
                {error, Reason} -> protocol_error(Reason, State)
            end;
        error -> protocol_error(invalid_plugin_response, State)
    end;
handle_plugin_decision(Decision, Frame, State) ->
    handle_ordinary_plugin_decision(Decision, Frame, State).

handle_ordinary_plugin_decision({pass, NewPluginState}, Frame, State) ->
    case maps:get(node, State) of
        undefined -> protocol_error(admission_required, State);
        _ -> handle_frame(Frame, State#{plugin_state := NewPluginState})
    end;
handle_ordinary_plugin_decision({block, NewPluginState}, _Frame, State) ->
    {[], State#{plugin_state := NewPluginState}};
handle_ordinary_plugin_decision({reply, {text, Data} = ReplyFrame, NewPluginState}, _Frame, State)
        when is_binary(Data); is_list(Data) ->
    {[ReplyFrame], State#{plugin_state := NewPluginState}};
handle_ordinary_plugin_decision({reply, {binary, Data} = ReplyFrame, NewPluginState}, _Frame, State)
        when is_binary(Data); is_list(Data) ->
    {[ReplyFrame], State#{plugin_state := NewPluginState}};
handle_ordinary_plugin_decision({reply, ping, NewPluginState}, _Frame, State) ->
    {[ping], State#{plugin_state := NewPluginState}};
handle_ordinary_plugin_decision({reply, pong, NewPluginState}, _Frame, State) ->
    {[pong], State#{plugin_state := NewPluginState}};
handle_ordinary_plugin_decision({close, Code, Reason, NewPluginState}, _Frame, State)
        when is_binary(Reason), byte_size(Reason) =< 123 ->
    case valid_close_code(Code) of
        true -> {[{close, Code, Reason}], State#{plugin_state := NewPluginState}};
        false -> protocol_error(invalid_plugin_response, State)
    end;
handle_ordinary_plugin_decision(_Decision, _Frame, State) ->
    protocol_error(invalid_plugin_response, State).

decode_application_term(Encoded, MaxTermDepth) ->
    try base64:decode(Encoded) of
        <<131, 80, _/binary>> -> error;
        <<131, _/binary>> = Bytes when byte_size(Bytes) =< ?MAX_APPLICATION_MESSAGE_SIZE ->
            case beam2js_etf:validate(Bytes, MaxTermDepth) of
                ok ->
                    try binary_to_term(Bytes, [safe]) of
                        Term -> {ok, Term}
                    catch error:badarg -> error end;
                error -> error
            end;
        _ -> error
    catch error:badarg -> error end.

decode_client_pid(#{<<"node">> := Node, <<"id">> := Id}, NodeId)
        when Node =:= NodeId, is_binary(Id), byte_size(Id) > 0, byte_size(Id) =< 20 ->
    case re:run(Id, <<"^(0|[1-9][0-9]*)$">>, [{capture, none}]) of
        match ->
            try binary_to_integer(Id) of
                Serial when Serial =< 18446744073709551615 ->
                    {ok, #{node => Node, id => Serial}};
                _ -> error
            catch error:badarg -> error end;
        nomatch -> error
    end;
decode_client_pid(_, _) ->
    error.

application_message_frame(#{node := Node, id := Id}, Term, NodeId, MaxTermDepth)
        when Node =:= NodeId, is_integer(Id), Id >= 0,
             Id =< 18446744073709551615 ->
    case valid_application_term(Term, 0, MaxTermDepth) of
        true ->
            Encoded = term_to_binary(Term),
            case byte_size(Encoded) =< ?MAX_APPLICATION_MESSAGE_SIZE of
                true -> {ok, #{<<"type">> => <<"application_message">>,
                               <<"version">> => ?VERSION,
                               <<"to">> => #{<<"node">> => Node,
                                              <<"id">> => integer_to_binary(Id)},
                               <<"term">> => base64:encode(Encoded)}};
                false -> error
            end;
        false -> error
    end;
application_message_frame(_, _, _, _) ->
    error.

valid_application_term(_Term, Depth, MaxDepth) when Depth > MaxDepth ->
    false;
valid_application_term(Term, _Depth, _MaxDepth)
        when is_atom(Term); is_integer(Term); is_float(Term); is_binary(Term) ->
    true;
valid_application_term(Term, Depth, MaxDepth) when is_tuple(Term) ->
    valid_application_list(tuple_to_list(Term), Depth + 1, MaxDepth);
valid_application_term(Term, Depth, MaxDepth) when is_map(Term) ->
    valid_application_pairs(maps:to_list(Term), Depth + 1, MaxDepth);
valid_application_term(Term, Depth, MaxDepth) when is_list(Term) ->
    valid_application_list(Term, Depth + 1, MaxDepth);
valid_application_term(_Term, _Depth, _MaxDepth) ->
    false.

valid_application_list([], _Depth, _MaxDepth) -> true;
valid_application_list([Head | Tail], Depth, MaxDepth) ->
    valid_application_term(Head, Depth, MaxDepth) andalso
        valid_application_list(Tail, Depth, MaxDepth);
valid_application_list(Tail, Depth, MaxDepth) ->
    valid_application_term(Tail, Depth, MaxDepth).

valid_application_pairs([], _Depth, _MaxDepth) -> true;
valid_application_pairs([{Key, Value} | Rest], Depth, MaxDepth) ->
    valid_application_term(Key, Depth, MaxDepth) andalso
        valid_application_term(Value, Depth, MaxDepth) andalso
        valid_application_pairs(Rest, Depth, MaxDepth).

handle_frame({text, Data}, #{node := Node, broker := Broker} = State)
        when is_binary(Node) ->
    case decode_json(Data) of
        {ok, Frame} ->
            case beam2js_dist_broker:command(Broker, self(), Frame) of
                ok -> {[], State};
                {error, Reason} -> protocol_error(Reason, State)
            end;
        error -> protocol_error(invalid_json, State)
    end;
handle_frame({text, _Data}, State) ->
    protocol_error(invalid_handshake, State);
handle_frame({binary, _Data}, State) ->
    protocol_error(binary_frames_not_supported, State);
handle_frame(_Frame, State) ->
    {[], State}.

websocket_info(admission_timeout, #{node := undefined} = State) ->
    {[{close, 1008, <<"authentication timeout">>}], State};
websocket_info(dist_overloaded, State) ->
    {[{close, 1013, <<"client is too slow">>}], State};
websocket_info({dist_frame, Data}, State) when is_binary(Data) ->
    {[{text, Data}], State};
websocket_info(_Info, State) ->
    {[], State}.

terminate(_Reason, _Req, #{broker := Broker, connection_reserved := true}) ->
    beam2js_dist_broker:disconnect(Broker, self()),
    ok;
terminate(_Reason, _Req, _State) ->
    ok.

allow_frame(Frame, State) ->
    Now = erlang:monotonic_time(millisecond),
    Started = maps:get(rate_window_started, State, Now),
    {WindowStart, MessageCount, ByteCount} =
        case Now - Started >= ?RATE_WINDOW_MS of
            true -> {Now, 0, 0};
            false -> {Started, maps:get(rate_message_count, State, 0),
                      maps:get(rate_byte_count, State, 0)}
        end,
    FrameSize = frame_size(Frame),
    NewMessageCount = MessageCount + 1,
    NewByteCount = ByteCount + FrameSize,
    MaxMessages = maps:get(max_distribution_messages_per_minute, State, 120),
    MaxBytes = maps:get(max_distribution_bytes_per_minute, State, 4194304),
    NewState = State#{rate_window_started := WindowStart,
                      rate_message_count := NewMessageCount,
                      rate_byte_count := NewByteCount},
    case NewMessageCount =< MaxMessages andalso NewByteCount =< MaxBytes of
        true -> {ok, NewState};
        false -> {error, NewState}
    end.

frame_size({text, Data}) when is_binary(Data) -> byte_size(Data);
frame_size({binary, Data}) when is_binary(Data) -> byte_size(Data);
frame_size(_) -> 0.

cancel_admission_timer(State) ->
    case maps:take(admission_timer, State) of
        {Timer, Rest} ->
            _ = erlang:cancel_timer(Timer),
            Rest;
        error -> State
    end.

reject_upgrade(Req, Status, Message, State) ->
    Headers = #{<<"content-type">> => <<"text/plain; charset=utf-8">>},
    {ok, cowboy_req:reply(Status, Headers, Message, Req), State}.

decode_json(Data) when is_binary(Data), byte_size(Data) =< ?MAX_FRAME_SIZE ->
    try json:decode(Data) of
        Frame when is_map(Frame) -> {ok, Frame};
        _ -> error
    catch
        error:_ -> error
    end;
decode_json(_) ->
    error.

encode_json(Value) ->
    iolist_to_binary(json:encode(Value)).

protocol_error(Reason, State) ->
    Frame = #{<<"type">> => <<"error">>, <<"reason">> => reason_binary(Reason)},
    {[{text, encode_json(Frame)}, {close, 1008, <<"invalid distribution frame">>}], State}.

valid_close_code(Code) when is_integer(Code), Code >= 1000, Code =< 1014,
                            Code =/= 1004, Code =/= 1005, Code =/= 1006 ->
    true;
valid_close_code(Code) when is_integer(Code), Code >= 3000, Code =< 4999 ->
    true;
valid_close_code(_) ->
    false.

reason_binary(Reason) when is_atom(Reason) ->
    atom_to_binary(Reason, utf8);
reason_binary(_) ->
    <<"protocol_error">>.
