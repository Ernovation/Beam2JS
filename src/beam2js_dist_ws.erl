-module(beam2js_dist_ws).
-behaviour(cowboy_websocket).

-export([init/2, websocket_init/1, websocket_handle/2, websocket_info/2, terminate/3]).

-define(VERSION, 1).
-define(MAX_FRAME_SIZE, 1048576).

init(Req, #{websocket_plugin := Plugin} = State)
        when is_atom(Plugin), Plugin =/= undefined ->
    PluginOptions = maps:get(websocket_plugin_options, State, #{}),
    case Plugin:init(Req, PluginOptions) of
        {ok, PluginState} ->
            Node = binary:encode_hex(crypto:strong_rand_bytes(16), lowercase),
            {cowboy_websocket, Req,
             State#{node => undefined, node_id => Node, plugin_state => PluginState},
             #{max_frame_size => ?MAX_FRAME_SIZE, idle_timeout => 120000}};
        {error, Reason} ->
            logger:warning("Distribution WebSocket plugin initialization failed: ~p", [Reason]),
            reject_upgrade(Req, 503, <<"authentication plugin unavailable">>, State);
        _ ->
            logger:error("Distribution WebSocket plugin returned an invalid init result"),
            reject_upgrade(Req, 503, <<"authentication plugin unavailable">>, State)
    end;
init(Req, State) ->
    reject_upgrade(Req, 503, <<"distribution authentication plugin required">>, State).

websocket_init(#{node_id := Node} = State) ->
    Challenge = #{<<"type">> => <<"challenge">>,
                  <<"version">> => ?VERSION, <<"node">> => Node},
    {[{text, encode_json(Challenge)}], State}.

websocket_handle(Frame, #{websocket_plugin := Plugin, plugin_state := PluginState} = State) ->
    case Plugin:handle_message(Frame, PluginState) of
        {pass, NewPluginState} ->
            handle_frame(Frame, State#{plugin_state := NewPluginState});
        {block, NewPluginState} ->
            {[], State#{plugin_state := NewPluginState}};
        {reply, {text, Data} = ReplyFrame, NewPluginState}
                when is_binary(Data); is_list(Data) ->
            {[ReplyFrame], State#{plugin_state := NewPluginState}};
        {reply, {binary, Data} = ReplyFrame, NewPluginState}
                when is_binary(Data); is_list(Data) ->
            {[ReplyFrame], State#{plugin_state := NewPluginState}};
        {reply, ping, NewPluginState} ->
            {[ping], State#{plugin_state := NewPluginState}};
        {reply, pong, NewPluginState} ->
            {[pong], State#{plugin_state := NewPluginState}};
        {close, Code, Reason, NewPluginState}
                when is_binary(Reason), byte_size(Reason) =< 123 ->
            case valid_close_code(Code) of
                true -> {[{close, Code, Reason}], State#{plugin_state := NewPluginState}};
                false -> protocol_error(invalid_plugin_response, State)
            end;
        _ ->
            protocol_error(invalid_plugin_response, State)
    end;
websocket_handle(_Frame, State) ->
    protocol_error(authentication_required, State).

handle_frame({text, Data}, #{node := undefined, node_id := NodeId, broker := Broker} = State) ->
    case decode_json(Data) of
        {ok, #{<<"type">> := <<"hello">>, <<"version">> := ?VERSION,
               <<"node">> := Node}} when is_binary(Node), Node =:= NodeId ->
            case beam2js_dist_broker:connect(Broker, self(), Node) of
                {ok, Node} ->
                    Welcome = #{<<"type">> => <<"welcome">>,
                                <<"version">> => ?VERSION, <<"node">> => Node},
                    {[{text, encode_json(Welcome)}], State#{node := Node}};
                {error, Reason} -> protocol_error(Reason, State)
            end;
        _ -> protocol_error(invalid_handshake, State)
    end;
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

websocket_info({dist_frame, Data}, State) when is_binary(Data) ->
    {[{text, Data}], State};
websocket_info(_Info, State) ->
    {[], State}.

terminate(_Reason, _Req, #{broker := Broker, node := Node}) when is_binary(Node) ->
    beam2js_dist_broker:disconnect(Broker, self()),
    ok;
terminate(_Reason, _Req, _State) ->
    ok.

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
