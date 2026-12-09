-module(beam2js_dist_broker).
-behaviour(gen_server).

-export([start_link/0, start_link/1, start_link/2,
         open_connection/2, connect/2, connect/3, command/3, disconnect/2]).
-export([init/1, handle_call/3, handle_cast/2, handle_info/2, terminate/2, code_change/3]).

-define(MAX_TERM_BYTES, 778240).
-define(DEFAULT_MAX_DISTRIBUTION_TERM_SIZE, 1048576).
-define(DEFAULT_MAX_DISTRIBUTION_TERM_DEPTH, 64).
-define(MAX_DISTRIBUTION_TERM_DEPTH, 256).
-define(DEFAULT_MAX_CONNECTIONS, 1000).
-define(DEFAULT_MAX_PROCESSES_PER_CONNECTION, 1000).
-define(DEFAULT_MAX_SERVER_MAILBOX, 1000).
-define(MAX_SOCKET_MAILBOX, 256).

start_link() ->
    start_link(?DEFAULT_MAX_DISTRIBUTION_TERM_SIZE,
               ?DEFAULT_MAX_DISTRIBUTION_TERM_DEPTH).

start_link(MaxTermSize) when is_integer(MaxTermSize), MaxTermSize > 0,
                             MaxTermSize =< ?DEFAULT_MAX_DISTRIBUTION_TERM_SIZE ->
    start_link(MaxTermSize, ?DEFAULT_MAX_DISTRIBUTION_TERM_DEPTH);
start_link(Options) when is_map(Options) ->
    start_link_options(Options);
start_link(_MaxTermSize) ->
    {error, invalid_max_distribution_term_size}.

start_link(MaxTermSize, MaxTermDepth)
        when is_integer(MaxTermSize), MaxTermSize > 0,
             MaxTermSize =< ?DEFAULT_MAX_DISTRIBUTION_TERM_SIZE,
             is_integer(MaxTermDepth), MaxTermDepth >= 0,
             MaxTermDepth =< ?MAX_DISTRIBUTION_TERM_DEPTH ->
    gen_server:start_link(?MODULE, [MaxTermSize, MaxTermDepth], []);
start_link(MaxTermSize, _MaxTermDepth)
        when not is_integer(MaxTermSize); MaxTermSize =< 0;
             MaxTermSize > ?DEFAULT_MAX_DISTRIBUTION_TERM_SIZE ->
    {error, invalid_max_distribution_term_size};
start_link(_MaxTermSize, _MaxTermDepth) ->
    {error, invalid_max_distribution_term_depth}.

start_link_options(Options) ->
    Defaults = #{max_distribution_term_size => ?DEFAULT_MAX_DISTRIBUTION_TERM_SIZE,
                 max_distribution_term_depth => ?DEFAULT_MAX_DISTRIBUTION_TERM_DEPTH,
                 max_distribution_connections => ?DEFAULT_MAX_CONNECTIONS,
                 max_distribution_processes_per_connection =>
                     ?DEFAULT_MAX_PROCESSES_PER_CONNECTION,
                 max_distribution_server_mailbox => ?DEFAULT_MAX_SERVER_MAILBOX},
    Config = maps:merge(Defaults, Options),
    case valid_limit(maps:get(max_distribution_term_size, Config), 1,
                     ?DEFAULT_MAX_DISTRIBUTION_TERM_SIZE) andalso
         valid_limit(maps:get(max_distribution_term_depth, Config), 0,
                     ?MAX_DISTRIBUTION_TERM_DEPTH) andalso
         valid_limit(maps:get(max_distribution_connections, Config), 1, 100000) andalso
         valid_limit(maps:get(max_distribution_processes_per_connection, Config), 1, 100000)
             andalso
         valid_limit(maps:get(max_distribution_server_mailbox, Config), 1, 100000) of
        true -> gen_server:start_link(?MODULE, Config, []);
        false -> {error, invalid_distribution_limits}
    end.

valid_limit(Value, Minimum, Maximum) ->
    is_integer(Value) andalso Value >= Minimum andalso Value =< Maximum.

open_connection(Broker, Socket) ->
    gen_server:call(Broker, {open_connection, Socket}).

connect(Broker, Socket) ->
    gen_server:call(Broker, {connect, Socket}).

connect(Broker, Socket, Node) ->
    gen_server:call(Broker, {connect, Socket, Node}).

command(Broker, Socket, Frame) ->
    gen_server:call(Broker, {command, Socket, Frame}).

disconnect(Broker, Socket) ->
    gen_server:call(Broker, {disconnect, Socket}).

init([MaxTermSize, MaxTermDepth]) ->
    init(#{max_distribution_term_size => MaxTermSize,
           max_distribution_term_depth => MaxTermDepth,
           max_distribution_connections => ?DEFAULT_MAX_CONNECTIONS,
           max_distribution_processes_per_connection => ?DEFAULT_MAX_PROCESSES_PER_CONNECTION,
           max_distribution_server_mailbox => ?DEFAULT_MAX_SERVER_MAILBOX});
init(Options) when is_map(Options) ->
    case application:ensure_all_started(crypto) of
        {ok, _Started} ->
            {ok, #{sessions => #{}, connections => #{}, processes => #{},
                   links => #{}, monitors => #{},
                   max_distribution_term_size =>
                       maps:get(max_distribution_term_size, Options),
                   max_distribution_term_depth =>
                       maps:get(max_distribution_term_depth, Options),
                   max_distribution_connections =>
                       maps:get(max_distribution_connections, Options),
                   max_distribution_processes_per_connection =>
                       maps:get(max_distribution_processes_per_connection, Options),
                   max_distribution_server_mailbox =>
                       maps:get(max_distribution_server_mailbox, Options),
                   noproc => payload(noproc), noconnection => payload(noconnection)}};
        {error, Reason} ->
            {stop, Reason}
    end.

handle_call({open_connection, Socket}, _From, State) ->
    case reserve_connection(Socket, State) of
        {ok, NewState} -> {reply, ok, NewState};
        {error, Reason} -> {reply, {error, Reason}, State}
    end;
handle_call({connect, Socket}, _From, State) ->
    Sessions = maps:get(sessions, State),
    Node = new_node_id(Sessions),
    case admit_connection(Socket, Node, State) of
        {ok, NewState} -> {reply, {ok, Node}, NewState};
        {error, Reason} -> {reply, {error, Reason}, State}
    end;
handle_call({connect, Socket, Node}, _From, State) ->
    Sessions = maps:get(sessions, State),
    case valid_node(Node) andalso not maps:is_key(Node, Sessions) of
        true ->
            case admit_connection(Socket, Node, State) of
                {ok, NewState} -> {reply, {ok, Node}, NewState};
                {error, Reason} -> {reply, {error, Reason}, State}
            end;
        false -> {reply, {error, invalid_node}, State}
    end;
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

reserve_connection(Socket, State) ->
    Connections = maps:get(connections, State),
    case {maps:is_key(Socket, Connections),
          map_size(Connections) < maps:get(max_distribution_connections, State)} of
        {true, _} -> {ok, State};
        {false, true} ->
            Ref = erlang:monitor(process, Socket),
            {ok, State#{connections := Connections#{Socket => #{node => undefined, ref => Ref}}}};
        {false, false} -> {error, connection_limit}
    end.

admit_connection(Socket, Node, State) ->
    case reserve_connection(Socket, State) of
        {ok, State0} ->
            Connections0 = maps:get(connections, State0),
            #{node := ExistingNode} = maps:get(Socket, Connections0),
            Sessions = maps:get(sessions, State0),
            case ExistingNode =:= undefined andalso not maps:is_key(Node, Sessions) of
                true ->
                    Connection = (maps:get(Socket, Connections0))#{node := Node},
                    {ok, State0#{sessions := Sessions#{Node => Socket},
                                 connections := Connections0#{Socket := Connection}}};
                false -> {error, invalid_node}
            end;
        Error -> Error
    end.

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
                    MaxProcesses = maps:get(max_distribution_processes_per_connection, State),
                    OwnedCount = length([ok || OwnerSocket <- maps:values(Processes),
                                               OwnerSocket =:= Socket]),
                    case OwnedCount < MaxProcesses of
                        true ->
                            send_frame(Socket,
                                #{<<"type">> => <<"registered">>, <<"pid">> => Pid}),
                            {ok, State#{processes := Processes#{Key => Socket}}};
                        false -> {error, registration_limit, State}
                    end;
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
    case {pid_key(From), send_destination(To), valid_payload(Term)} of
        {{ok, {Node, _} = FromKey}, {pid, ToKey}, true} ->
            case maps:find(ToKey, maps:get(processes, State)) of
                {ok, ToSocket} -> deliver(ToSocket, FromKey, ToKey, Term), {ok, State};
                error -> {ok, State}
            end;
        {{ok, {Node, _}}, {server, Name}, true} ->
            case send_to_server(Name, Term,
                                maps:get(max_distribution_term_size, State),
                                maps:get(max_distribution_term_depth, State),
                                maps:get(max_distribution_server_mailbox, State)) of
                ok -> {ok, State};
                error -> {error, invalid_send, State}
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
            Sessions = case Node of
                           undefined -> maps:get(sessions, State);
                           _ -> maps:remove(Node, maps:get(sessions, State))
                       end,
            State0 = State#{connections := Rest, sessions := Sessions},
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
    case process_info(Socket, message_queue_len) of
        {message_queue_len, QueueLength} when QueueLength < ?MAX_SOCKET_MAILBOX ->
            Socket ! {dist_frame, iolist_to_binary(json:encode(Frame))};
        {message_queue_len, ?MAX_SOCKET_MAILBOX} ->
            Socket ! dist_overloaded;
        {message_queue_len, _} ->
            ok;
        undefined ->
            ok
    end,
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

send_destination(#{<<"node">> := <<"server">>, <<"name">> := Name}) when is_binary(Name) ->
    {server, Name};
send_destination(Value) ->
    case pid_key(Value) of
        {ok, Key} -> {pid, Key};
        error -> error
    end.

send_to_server(Name, Payload, MaxTermSize, MaxTermDepth, MaxMailbox) ->
    case {existing_atom(Name), safe_term(Payload, MaxTermSize, MaxTermDepth)} of
        {{ok, ProcessName}, {ok, Term}} ->
            case whereis(ProcessName) of
                undefined -> ok;
                Pid ->
                    case process_info(Pid, message_queue_len) of
                        {message_queue_len, QueueLength} when QueueLength < MaxMailbox ->
                            Pid ! Term,
                            ok;
                        _ -> error
                    end
            end;
        _ -> error
    end.

existing_atom(Name) ->
    try binary_to_existing_atom(Name, utf8) of
        Atom -> {ok, Atom}
    catch
        error:badarg -> error
    end.

safe_term(Value, MaxTermSize, MaxTermDepth)
        when is_binary(Value), byte_size(Value) =< 1048576 ->
    try base64:decode(Value) of
        Bytes -> safe_term_bytes(Bytes, MaxTermSize, MaxTermDepth)
    catch
        error:badarg -> error
    end;
safe_term(_, _, _) ->
    error.

safe_term_bytes(<<131, 80, Size:32/unsigned-big, Compressed/binary>>,
                MaxTermSize, MaxTermDepth) ->
    case Size + 1 =< MaxTermSize of
        true ->
            case bounded_uncompress(Compressed, MaxTermSize - 1) of
                {ok, Plain} when byte_size(Plain) =:= Size ->
                    decode_safe_term(<<131, Plain/binary>>, MaxTermDepth);
                _ -> error
            end;
        false -> error
    end;
safe_term_bytes(<<131, Tag, _/binary>> = Bytes, MaxTermSize, MaxTermDepth)
        when Tag =/= 80, byte_size(Bytes) =< MaxTermSize ->
    decode_safe_term(Bytes, MaxTermDepth);
safe_term_bytes(_, _, _) ->
    error.

decode_safe_term(Bytes, MaxTermDepth) ->
    case beam2js_etf:validate(Bytes, MaxTermDepth) of
        ok ->
            try binary_to_term(Bytes, [safe, used]) of
                {Term, Used} when Used =:= byte_size(Bytes) -> {ok, Term};
                _ -> error
            catch
                error:badarg -> error
            end;
        error -> error
    end.

bounded_uncompress(Compressed, MaxSize) ->
    Z = zlib:open(),
    try
        ok = zlib:inflateInit(Z),
        case inflate_bounded(Z, Compressed, MaxSize, 0, []) of
            {ok, Plain} ->
                ok = zlib:inflateEnd(Z),
                {ok, Plain};
            error -> error
        end
    catch
        error:badarg -> error;
        error:data_error -> error;
        error:einval -> error
    after
        zlib:close(Z)
    end.

inflate_bounded(Z, Input, MaxSize, Size, Chunks) ->
    case zlib:safeInflate(Z, Input) of
        {continue, Output} ->
            add_inflated_chunk(Z, [], Output, MaxSize, Size, Chunks);
        {finished, Output} ->
            case add_chunk(Output, MaxSize, Size, Chunks) of
                {ok, _NewSize, NewChunks} ->
                    {ok, iolist_to_binary(lists:reverse(NewChunks))};
                error -> error
            end;
        {need_dictionary, _Adler, _Output} ->
            error
    end.

add_inflated_chunk(Z, Input, Output, MaxSize, Size, Chunks) ->
    case add_chunk(Output, MaxSize, Size, Chunks) of
        {ok, NewSize, NewChunks} ->
            inflate_bounded(Z, Input, MaxSize, NewSize, NewChunks);
        error -> error
    end.

add_chunk(Output, MaxSize, Size, Chunks) ->
    ChunkSize = iolist_size(Output),
    case Size + ChunkSize =< MaxSize of
        true -> {ok, Size + ChunkSize, [Output | Chunks]};
        false -> error
    end.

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
