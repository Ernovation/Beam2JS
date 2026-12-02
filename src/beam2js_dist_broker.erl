-module(beam2js_dist_broker).
-behaviour(gen_server).

-export([start_link/0, connect/2, command/3, disconnect/2]).
-export([init/1, handle_call/3, handle_cast/2, handle_info/2, terminate/2, code_change/3]).

-define(MAX_TERM_BYTES, 778240).

start_link() ->
    gen_server:start_link(?MODULE, [], []).

connect(Broker, Socket) ->
    gen_server:call(Broker, {connect, Socket}).

command(Broker, Socket, Frame) ->
    gen_server:call(Broker, {command, Socket, Frame}).

disconnect(Broker, Socket) ->
    gen_server:call(Broker, {disconnect, Socket}).

init([]) ->
    case application:ensure_all_started(crypto) of
        {ok, _Started} ->
            {ok, #{sessions => #{}, connections => #{}, processes => #{},
                   links => #{}, monitors => #{},
                   noproc => payload(noproc), noconnection => payload(noconnection)}};
        {error, Reason} ->
            {stop, Reason}
    end.

handle_call({connect, Socket}, _From, State) ->
    Sessions = maps:get(sessions, State),
    Node = new_node_id(Sessions),
    Ref = erlang:monitor(process, Socket),
    Connection = #{node => Node, ref => Ref},
    {reply, {ok, Node}, State#{sessions := Sessions#{Node => Socket},
                               connections := (maps:get(connections, State))#{Socket => Connection}}};
handle_call({command, Socket, Frame}, _From, State) when is_map(Frame) ->
    case maps:find(Socket, maps:get(connections, State)) of
        {ok, #{node := Node}} ->
            case command(Node, Socket, Frame, State) of
                {ok, NewState} -> {reply, ok, NewState};
                {error, Reason, NewState} -> {reply, {error, Reason}, NewState}
            end;
        error -> {reply, {error, not_connected}, State}
    end;
handle_call({command, _Socket, _Frame}, _From, State) ->
    {reply, {error, invalid_frame}, State};
handle_call({disconnect, Socket}, _From, State) ->
    {reply, ok, drop_connection(Socket, State)};
handle_call(_Request, _From, State) ->
    {reply, {error, bad_request}, State}.

handle_cast(_Message, State) ->
    {noreply, State}.

handle_info({'DOWN', Ref, process, Socket, _Reason}, State) ->
    case maps:find(Socket, maps:get(connections, State)) of
        {ok, #{ref := Ref}} -> {noreply, drop_connection(Socket, State)};
        _ -> {noreply, State}
    end;
handle_info(_Message, State) ->
    {noreply, State}.

terminate(_Reason, _State) ->
    ok.

code_change(_OldVersion, State, _Extra) ->
    {ok, State}.

command(Node, Socket, #{<<"type">> := <<"register">>, <<"pid">> := Pid}, State) ->
    case pid_key(Pid) of
        {ok, {Node, _} = Key} ->
            Processes = maps:get(processes, State),
            case maps:find(Key, Processes) of
                error ->
                    send_frame(Socket, #{<<"type">> => <<"registered">>, <<"pid">> => Pid}),
                    {ok, State#{processes := Processes#{Key => Socket}}};
                {ok, Socket} ->
                    send_frame(Socket, #{<<"type">> => <<"registered">>, <<"pid">> => Pid}),
                    {ok, State};
                {ok, _OtherSocket} -> {error, pid_in_use, State}
            end;
        _ -> {error, invalid_pid, State}
    end;
command(Node, Socket, #{<<"type">> := <<"process_down">>, <<"pid">> := Pid,
                        <<"reason">> := Reason}, State) ->
    case {pid_key(Pid), valid_payload(Reason)} of
        {{ok, {Node, _} = Key}, true} ->
            case owned_process(Key, Socket, State) of
                true -> {ok, process_down(Key, Reason, undefined, State)};
                false -> {error, unknown_process, State}
            end;
        _ -> {error, invalid_process_down, State}
    end;
command(Node, _Socket, #{<<"type">> := <<"send">>, <<"from">> := From,
                         <<"to">> := To, <<"term">> := Term}, State) ->
    case {pid_key(From), pid_key(To), valid_payload(Term)} of
        {{ok, {Node, _} = FromKey}, {ok, ToKey}, true} ->
            case maps:find(ToKey, maps:get(processes, State)) of
                {ok, Socket} -> deliver(Socket, FromKey, ToKey, Term), {ok, State};
                error -> {ok, State}
            end;
        _ -> {error, invalid_send, State}
    end;
command(Node, Socket, #{<<"type">> := <<"link">>, <<"from">> := From, <<"to">> := To}, State) ->
    case {pid_key(From), pid_key(To)} of
        {{ok, {Node, _} = FromKey}, {ok, ToKey}} ->
            case owned_process(FromKey, Socket, State) of
                false -> {error, unknown_process, State};
                true ->
                    case maps:is_key(ToKey, maps:get(processes, State)) of
                        false ->
                            send_exit(FromKey, ToKey, missing_reason(ToKey, State), State),
                            {ok, State};
                        true ->
                            Pair = link_key(FromKey, ToKey),
                            send_peer(ToKey, #{<<"type">> => <<"linked">>,
                                <<"to">> => address(ToKey), <<"from">> => address(FromKey)}, State),
                            {ok, State#{links := (maps:get(links, State))#{Pair => true}}}
                    end
            end;
        _ -> {error, invalid_link, State}
    end;
command(Node, Socket, #{<<"type">> := <<"unlink">>, <<"from">> := From, <<"to">> := To}, State) ->
    case {pid_key(From), pid_key(To)} of
        {{ok, {Node, _} = FromKey}, {ok, ToKey}} ->
            case owned_process(FromKey, Socket, State) of
                false -> {error, unknown_process, State};
                true ->
                    Pair = link_key(FromKey, ToKey),
                    Links = maps:get(links, State),
                    case maps:is_key(Pair, Links) of
                        true ->
                            send_peer(ToKey, #{<<"type">> => <<"unlinked">>,
                                <<"to">> => address(ToKey), <<"from">> => address(FromKey)}, State);
                        false -> ok
                    end,
                    {ok, State#{links := maps:remove(Pair, Links)}}
            end;
        _ -> {error, invalid_unlink, State}
    end;
command(Node, Socket, #{<<"type">> := <<"monitor">>, <<"from">> := From,
                        <<"to">> := To, <<"ref">> := Ref}, State) ->
    case {pid_key(From), pid_key(To), pid_key(Ref)} of
        {{ok, {Node, _} = FromKey}, {ok, ToKey}, {ok, {Node, _} = RefKey}} ->
            case owned_process(FromKey, Socket, State) of
                false -> {error, unknown_process, State};
                true ->
                    case maps:is_key(ToKey, maps:get(processes, State)) of
                        false ->
                            send_down(FromKey, RefKey, ToKey, missing_reason(ToKey, State), State),
                            {ok, State};
                        true ->
                            Monitors = maps:get(monitors, State),
                            send_peer(ToKey, #{<<"type">> => <<"monitor_add">>,
                                <<"to">> => address(ToKey), <<"from">> => address(FromKey),
                                <<"ref">> => address(RefKey)}, State),
                            {ok, State#{monitors := Monitors#{RefKey =>
                                #{owner => FromKey, target => ToKey}}}}
                    end
            end;
        _ -> {error, invalid_monitor, State}
    end;
command(Node, Socket, #{<<"type">> := <<"demonitor">>, <<"from">> := From,
                        <<"ref">> := Ref}, State) ->
    case {pid_key(From), pid_key(Ref)} of
        {{ok, {Node, _} = FromKey}, {ok, {Node, _} = RefKey}} ->
            case owned_process(FromKey, Socket, State) of
                false -> {error, unknown_process, State};
                true ->
                    Monitors = maps:get(monitors, State),
                    case maps:find(RefKey, Monitors) of
                        {ok, #{owner := FromKey, target := TargetKey}} ->
                            send_peer(TargetKey, #{<<"type">> => <<"monitor_remove">>,
                                <<"to">> => address(TargetKey), <<"from">> => address(FromKey),
                                <<"ref">> => address(RefKey)}, State),
                            {ok, State#{monitors := maps:remove(RefKey, Monitors)}};
                        _ -> {ok, State}
                    end
            end;
        _ -> {error, invalid_demonitor, State}
    end;
command(Node, Socket, #{<<"type">> := <<"exit_signal">>, <<"from">> := From,
                        <<"to">> := To, <<"reason">> := Reason}, State) ->
    case {pid_key(From), pid_key(To), valid_payload(Reason)} of
        {{ok, {Node, _} = FromKey}, {ok, ToKey}, true} ->
            case owned_process(FromKey, Socket, State) of
                false -> {error, unknown_process, State};
                true ->
                    case maps:find(ToKey, maps:get(processes, State)) of
                        {ok, ToSocket} ->
                            send_frame(ToSocket, #{<<"type">> => <<"signal">>,
                                <<"to">> => address(ToKey), <<"from">> => address(FromKey),
                                <<"reason">> => Reason});
                        error -> ok
                    end,
                    {ok, State}
            end;
        _ -> {error, invalid_exit_signal, State}
    end;
command(_Node, _Socket, _Frame, State) ->
    {error, unknown_operation, State}.

drop_connection(Socket, State) ->
    Connections = maps:get(connections, State),
    case maps:take(Socket, Connections) of
        error -> State;
        {#{node := Node, ref := Ref}, Rest} ->
            erlang:demonitor(Ref, [flush]),
            Processes = maps:get(processes, State),
            Keys = [Key || {Key = {Owner, _}, OwnerSocket} <- maps:to_list(Processes),
                           Owner =:= Node, OwnerSocket =:= Socket],
            State0 = State#{connections := Rest,
                            sessions := maps:remove(Node, maps:get(sessions, State))},
            lists:foldl(fun(Key, Acc) ->
                process_down(Key, maps:get(noconnection, Acc), Node, Acc)
            end, State0, Keys)
    end.

process_down(Key, Reason, SuppressNode, State) ->
    Links = maps:get(links, State),
    {RemovedLinks, KeptLinks} = maps:fold(fun(Pair, Value, {Removed, Kept}) ->
        case Pair of
            {Key, Peer} ->
                send_exit(Peer, Key, Reason, State),
                {Removed#{Pair => Value}, Kept};
            {Peer, Key} ->
                send_exit(Peer, Key, Reason, State),
                {Removed#{Pair => Value}, Kept};
            _ -> {Removed, Kept#{Pair => Value}}
        end
    end, {#{}, #{}}, Links),
    _ = RemovedLinks,
    Monitors = maps:get(monitors, State),
    {RemovedMonitors, KeptMonitors} = maps:fold(fun(Ref, Monitor, {Removed, Kept}) ->
        #{owner := Owner, target := Target} = Monitor,
        case {Target =:= Key, Owner =:= Key} of
            {true, _} ->
                case node_of(Owner) =/= SuppressNode andalso maps:is_key(Owner, maps:get(processes, State)) of
                    true -> send_down(Owner, Ref, Key, Reason, State);
                    false -> ok
                end,
                {Removed#{Ref => Monitor}, Kept};
            {false, true} ->
                send_peer(Target, #{<<"type">> => <<"monitor_remove">>,
                    <<"to">> => address(Target), <<"from">> => address(Owner),
                    <<"ref">> => address(Ref)}, State),
                {Removed#{Ref => Monitor}, Kept};
            _ -> {Removed, Kept#{Ref => Monitor}}
        end
    end, {#{}, #{}}, Monitors),
    _ = RemovedMonitors,
    State#{processes := maps:remove(Key, maps:get(processes, State)),
           links := KeptLinks, monitors := KeptMonitors}.

send_exit(ToKey, FromKey, Reason, State) ->
    case maps:find(ToKey, maps:get(processes, State)) of
        {ok, Socket} ->
            send_frame(Socket, #{<<"type">> => <<"exit">>,
                <<"to">> => address(ToKey), <<"from">> => address(FromKey),
                <<"reason">> => Reason});
        error -> ok
    end.

send_down(ToKey, RefKey, TargetKey, Reason, State) ->
    case maps:find(ToKey, maps:get(processes, State)) of
        {ok, Socket} ->
            send_frame(Socket, #{<<"type">> => <<"down">>,
                <<"to">> => address(ToKey), <<"ref">> => address(RefKey),
                <<"target">> => address(TargetKey), <<"reason">> => Reason});
        error -> ok
    end.

deliver(Socket, FromKey, ToKey, Term) ->
    send_frame(Socket, #{<<"type">> => <<"deliver">>,
        <<"to">> => address(ToKey), <<"from">> => address(FromKey), <<"term">> => Term}).

send_peer(Key, Frame, State) ->
    case maps:find(Key, maps:get(processes, State)) of
        {ok, Socket} -> send_frame(Socket, Frame);
        error -> ok
    end.

send_frame(Socket, Frame) ->
    Socket ! {dist_frame, iolist_to_binary(json:encode(Frame))},
    ok.

owned_process(Key, Socket, State) ->
    maps:get(Key, maps:get(processes, State), undefined) =:= Socket.

pid_key(#{<<"node">> := Node, <<"id">> := Id}) when is_binary(Node), is_binary(Id) ->
    case valid_node(Node) andalso valid_serial(Id) of
        true -> {ok, {Node, Id}};
        false -> error
    end;
pid_key(_) ->
    error.

valid_node(Node) when byte_size(Node) =:= 32 ->
    lists:all(fun(C) -> (C >= $0 andalso C =< $9) orelse (C >= $a andalso C =< $f) end,
              binary_to_list(Node));
valid_node(_) ->
    false.

valid_serial(<<"0">>) -> true;
valid_serial(Id) when is_binary(Id), byte_size(Id) > 0, byte_size(Id) =< 20 ->
    First = binary:first(Id),
    Rest = binary:part(Id, 1, byte_size(Id) - 1),
    First >= $1 andalso First =< $9 andalso
        lists:all(fun(C) -> C >= $0 andalso C =< $9 end, binary_to_list(Rest)) andalso
        binary_to_integer(Id) =< 18446744073709551615;
valid_serial(_) ->
    false.

valid_payload(Value) when is_binary(Value), byte_size(Value) =< 1048576 ->
    try base64:decode(Value) of
        Decoded -> byte_size(Decoded) =< ?MAX_TERM_BYTES
    catch
        error:badarg -> false
    end;
valid_payload(_) ->
    false.

link_key(A, B) when A =< B -> {A, B};
link_key(A, B) -> {B, A}.

node_of({Node, _}) -> Node.

missing_reason({Node, _}, State) ->
    case maps:is_key(Node, maps:get(sessions, State)) of
        true -> maps:get(noproc, State);
        false -> maps:get(noconnection, State)
    end.

address({Node, Id}) ->
    #{<<"node">> => Node, <<"id">> => Id}.

payload(Term) ->
    base64:encode(term_to_binary(Term)).

new_node_id(Sessions) ->
    Node = binary:encode_hex(crypto:strong_rand_bytes(16), lowercase),
    case maps:is_key(Node, Sessions) of
        true -> new_node_id(Sessions);
        false -> Node
    end.
