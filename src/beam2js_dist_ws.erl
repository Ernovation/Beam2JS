-module(beam2js_dist_ws).
-behaviour(cowboy_websocket).

-export([init/2, websocket_init/1, websocket_handle/2, websocket_info/2, terminate/3]).

-define(VERSION, 1).
-define(MAX_FRAME_SIZE, 1048576).

init(Req, State) ->
    {cowboy_websocket, Req, State#{node => undefined},
     #{max_frame_size => ?MAX_FRAME_SIZE, idle_timeout => 120000}}.

websocket_init(State) ->
    {[], State}.

websocket_handle({text, Data}, #{node := undefined, broker := Broker} = State) ->
    case decode_json(Data) of
        {ok, #{<<"type">> := <<"hello">>, <<"version">> := ?VERSION}} ->
            case beam2js_dist_broker:connect(Broker, self()) of
                {ok, Node} ->
                    Welcome = #{<<"type">> => <<"welcome">>,
                                <<"version">> => ?VERSION, <<"node">> => Node},
                    {[{text, encode_json(Welcome)}], State#{node := Node}};
                {error, Reason} -> protocol_error(Reason, State)
            end;
        _ -> protocol_error(invalid_handshake, State)
    end;
websocket_handle({text, Data}, #{node := Node, broker := Broker} = State)
        when is_binary(Node) ->
    case decode_json(Data) of
        {ok, Frame} ->
            case beam2js_dist_broker:command(Broker, self(), Frame) of
                ok -> {[], State};
                {error, Reason} -> protocol_error(Reason, State)
            end;
        error -> protocol_error(invalid_json, State)
    end;
websocket_handle({text, _Data}, State) ->
    protocol_error(invalid_handshake, State);
websocket_handle({binary, _Data}, State) ->
    protocol_error(binary_frames_not_supported, State);
websocket_handle(_Frame, State) ->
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

reason_binary(Reason) when is_atom(Reason) ->
    atom_to_binary(Reason, utf8);
reason_binary(_) ->
    <<"protocol_error">>.
