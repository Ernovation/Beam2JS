-module(distribution_broker_cases).
-export([run/0]).

run() ->
    Parent = self(),
    SocketA = spawn(fun() -> socket(Parent, a) end),
    SocketB = spawn(fun() -> socket(Parent, b) end),
    {ok, Broker} = beam2js_dist_broker:start_link(),
    {error, invalid_max_distribution_term_size} =
        beam2js_dist_broker:start_link(1048577),
    {error, invalid_max_distribution_term_depth} =
        beam2js_dist_broker:start_link(1048576, 257),
    {ok, NodeA} = beam2js_dist_broker:connect(Broker, SocketA),
    {ok, NodeB} = beam2js_dist_broker:connect(Broker, SocketB),
    32 = byte_size(NodeA),
    32 = byte_size(NodeB),
    true = lists:all(fun(C) -> (C >= $0 andalso C =< $9) orelse
                              (C >= $a andalso C =< $f) end, binary_to_list(NodeA)),
    false = NodeA =:= NodeB,
    PidA = address(NodeA, <<"1">>),
    PidB = address(NodeB, <<"2">>),
    Ref = address(NodeA, <<"3">>),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"register">>, <<"pid">> => PidA}),
    <<"registered">> = frame_type(a),
    ServerReceiver = spawn(fun() -> server_receiver(Parent) end),
    true = register(server_receiver, ServerReceiver),
    ServerTarget = #{<<"node">> => <<"server">>, <<"name">> => <<"server_receiver">>},
    CompressedTerm = base64:encode(term_to_binary({hello, 42}, [compressed])),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => ServerTarget, <<"term">> => CompressedTerm}),
    receive {server_message, {hello, 42}} -> ok after 1000 -> error(no_server_message) end,
    ChainedListETF = <<131, (lists:foldr(
        fun(Value, Tail) -> <<108, 1:32/unsigned-big, 97, Value, Tail/binary>> end,
        <<106>>, lists:seq(1, 70)))/binary>>,
    ok = beam2js_etf:validate(ChainedListETF, 64),
    ExpectedList = lists:seq(1, 70),
    ExpectedList = binary_to_term(ChainedListETF),
    ChainedList = base64:encode(ChainedListETF),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => ServerTarget, <<"term">> => ChainedList}),
    receive {server_message, ExpectedList} -> ok after 1000 -> error(no_chained_list) end,
    DeepTerm = lists:foldl(fun(_, Term) -> {Term} end, true, lists:seq(1, 65)),
    AtDepthLimit = lists:foldl(fun(_, Term) -> {Term} end, true, lists:seq(1, 64)),
    ok = beam2js_etf:validate(term_to_binary(AtDepthLimit), 64),
    64 = beam2js_etf:term_depth(AtDepthLimit),
    error = beam2js_etf:validate(term_to_binary(DeepTerm), 64),
    DeepEncoded = base64:encode(term_to_binary(DeepTerm)),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => ServerTarget, <<"term">> => DeepEncoded}),
    DeepCompressed = base64:encode(term_to_binary(DeepTerm, [compressed])),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => ServerTarget, <<"term">> => DeepCompressed}),
    OverDefaultLimit = base64:encode(
        term_to_binary({payload, binary:copy(<<0>>, 1048576)}, [compressed])),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => ServerTarget, <<"term">> => OverDefaultLimit}),
    UnknownAtom = <<"beam2js_unknown_atom_for_safe_distribution_test">>,
    UnsafeTerm = <<131, 119, (byte_size(UnknownAtom)), UnknownAtom/binary>>,
    {error, invalid_send} = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => ServerTarget, <<"term">> => base64:encode(UnsafeTerm)}),
    AtomCount = erlang:system_info(atom_count),
    UnknownTarget = #{<<"node">> => <<"server">>,
                      <<"name">> => <<"beam2js_unknown_server_process">>},
    {error, invalid_send} = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => UnknownTarget, <<"term">> => CompressedTerm}),
    AtomCount = erlang:system_info(atom_count),
    ok = beam2js_dist_broker:command(Broker, SocketB,
        #{<<"type">> => <<"register">>, <<"pid">> => PidB}),
    <<"registered">> = frame_type(b),
    Term = base64:encode(term_to_binary({hello, 42})),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, SocketB,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => PidB, <<"term">> => Term}),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => PidB, <<"term">> => Term}),
    #{<<"type">> := <<"deliver">>, <<"from">> := PidA, <<"term">> := Term} = frame(b),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"monitor">>, <<"from">> => PidA,
          <<"to">> => PidB, <<"ref">> => Ref}),
    <<"monitor_add">> = frame_type(b),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"link">>, <<"from">> => PidA, <<"to">> => PidB}),
    <<"linked">> = frame_type(b),
    Reason = base64:encode(term_to_binary(custom)),
    ok = beam2js_dist_broker:command(Broker, SocketB,
        #{<<"type">> => <<"process_down">>, <<"pid">> => PidB, <<"reason">> => Reason}),
    #{<<"type">> := <<"exit">>, <<"to">> := PidA, <<"from">> := PidB,
      <<"reason">> := Reason} = frame(a),
    #{<<"type">> := <<"down">>, <<"to">> := PidA, <<"target">> := PidB,
      <<"ref">> := Ref, <<"reason">> := Reason} = frame(a),
    PidB2 = address(NodeB, <<"4">>),
    ok = beam2js_dist_broker:command(Broker, SocketB,
        #{<<"type">> => <<"register">>, <<"pid">> => PidB2}),
    <<"registered">> = frame_type(b),
    Ref2 = address(NodeA, <<"7">>),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"monitor">>, <<"from">> => PidA,
          <<"to">> => PidB2, <<"ref">> => Ref2}),
    <<"monitor_add">> = frame_type(b),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"demonitor">>, <<"from">> => PidA, <<"ref">> => Ref2}),
    <<"monitor_remove">> = frame_type(b),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"link">>, <<"from">> => PidA, <<"to">> => PidB2}),
    <<"linked">> = frame_type(b),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"unlink">>, <<"from">> => PidA, <<"to">> => PidB2}),
    <<"unlinked">> = frame_type(b),
    ok = beam2js_dist_broker:command(Broker, SocketB,
        #{<<"type">> => <<"process_down">>, <<"pid">> => PidB2, <<"reason">> => Reason}),
    receive
        {frame, a, _Unexpected} -> error(unlinked_process_received_exit)
    after 50 ->
        ok
    end,
    Missing = address(NodeB, <<"5">>),
    MissingRef = address(NodeA, <<"6">>),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"monitor">>, <<"from">> => PidA,
          <<"to">> => Missing, <<"ref">> => MissingRef}),
    #{<<"type">> := <<"down">>, <<"reason">> := NoProc} = frame(a),
    NoProc = base64:encode(term_to_binary(noproc)),
    PidB3 = address(NodeB, <<"8">>),
    Ref3 = address(NodeA, <<"9">>),
    ok = beam2js_dist_broker:command(Broker, SocketB,
        #{<<"type">> => <<"register">>, <<"pid">> => PidB3}),
    <<"registered">> = frame_type(b),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"monitor">>, <<"from">> => PidA,
          <<"to">> => PidB3, <<"ref">> => Ref3}),
    <<"monitor_add">> = frame_type(b),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"link">>, <<"from">> => PidA, <<"to">> => PidB3}),
    <<"linked">> = frame_type(b),
    ok = beam2js_dist_broker:disconnect(Broker, SocketB),
    #{<<"type">> := <<"exit">>, <<"from">> := PidB3, <<"reason">> := NoConnection} = frame(a),
    #{<<"type">> := <<"down">>, <<"target">> := PidB3, <<"ref">> := Ref3,
      <<"reason">> := NoConnection} = frame(a),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"link">>, <<"from">> => PidA, <<"to">> => Missing}),
    #{<<"type">> := <<"exit">>, <<"reason">> := NoConnection} = frame(a),
    NoConnection = base64:encode(term_to_binary(noconnection)),
    ok = beam2js_dist_broker:disconnect(Broker, SocketA),
    gen_server:stop(Broker),
    SocketA ! stop,
    SocketB ! stop,
    small_limit_test(Parent),
    custom_depth_test(Parent),
    resource_limits_test(Parent),
    slow_socket_queue_test(Parent),
    unregister(server_receiver),
    ServerReceiver ! stop,
    io:format("Broker routing, link/monitor cleanup, and unlink verified~n"),
    ok.

small_limit_test(Parent) ->
    {error, invalid_max_distribution_term_size} =
        beam2js_dist_broker:start_link(1048577),
    Socket = spawn(fun() -> socket(Parent, limited) end),
    {ok, Broker} = beam2js_dist_broker:start_link(71),
    {ok, Node} = beam2js_dist_broker:connect(Broker, Socket),
    From = address(Node, <<"1">>),
    Target = #{<<"node">> => <<"server">>, <<"name">> => <<"server_receiver">>},
    AtLimit = base64:encode(term_to_binary(
        {payload, binary:copy(<<0>>, 54)}, [compressed])),
    ok = beam2js_dist_broker:command(Broker, Socket,
        #{<<"type">> => <<"send">>, <<"from">> => From,
          <<"to">> => Target, <<"term">> => AtLimit}),
    LargeBinary = term_to_binary({payload, binary:copy(<<0>>, 128)}, [compressed]),
    LargeTerm = base64:encode(LargeBinary),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, Socket,
        #{<<"type">> => <<"send">>, <<"from">> => From,
          <<"to">> => Target, <<"term">> => LargeTerm}),
    <<131, 80, _DeclaredSize:32/unsigned-big, CompressedBody/binary>> = LargeBinary,
    Underdeclared = base64:encode(<<131, 80, 1:32/unsigned-big, CompressedBody/binary>>),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, Socket,
        #{<<"type">> => <<"send">>, <<"from">> => From,
          <<"to">> => Target, <<"term">> => Underdeclared}),
    Malformed = base64:encode(<<131, 80, 3:32/unsigned-big, 0, 0, 0, 0>>),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, Socket,
        #{<<"type">> => <<"send">>, <<"from">> => From,
          <<"to">> => Target, <<"term">> => Malformed}),
    ok = beam2js_dist_broker:disconnect(Broker, Socket),
    gen_server:stop(Broker),
    Socket ! stop.

custom_depth_test(Parent) ->
    Socket = spawn(fun() -> socket(Parent, custom_depth) end),
    {ok, Broker} = beam2js_dist_broker:start_link(1048576, 2),
    {ok, Node} = beam2js_dist_broker:connect(Broker, Socket),
    From = address(Node, <<"1">>),
    Target = #{<<"node">> => <<"server">>, <<"name">> => <<"server_receiver">>},
    TooDeep = lists:foldl(fun(_, Term) -> {Term} end, true, lists:seq(1, 3)),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, Socket,
        #{<<"type">> => <<"send">>, <<"from">> => From,
          <<"to">> => Target, <<"term">> => base64:encode(term_to_binary(TooDeep))}),
    ok = beam2js_dist_broker:disconnect(Broker, Socket),
    gen_server:stop(Broker),
    Socket ! stop.

resource_limits_test(Parent) ->
    SocketA = spawn(fun() -> socket(Parent, quota_a) end),
    SocketB = spawn(fun() -> socket(Parent, quota_b) end),
    {ok, Broker} = beam2js_dist_broker:start_link(
        #{max_distribution_connections => 1,
          max_distribution_processes_per_connection => 1,
          max_distribution_server_mailbox => 1}),
    ok = beam2js_dist_broker:open_connection(Broker, SocketA),
    {error, connection_limit} = beam2js_dist_broker:open_connection(Broker, SocketB),
    {ok, Node} = beam2js_dist_broker:connect(Broker, SocketA),
    PidA = address(Node, <<"1">>),
    PidB = address(Node, <<"2">>),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"register">>, <<"pid">> => PidA}),
    <<"registered">> = frame_type(quota_a),
    {error, registration_limit} = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"register">>, <<"pid">> => PidB}),
    Blocked = spawn(fun() -> receive stop -> ok end end),
    true = register(quota_receiver, Blocked),
    Blocked ! queued,
    {message_queue_len, 1} = process_info(Blocked, message_queue_len),
    Target = #{<<"node">> => <<"server">>, <<"name">> => <<"quota_receiver">>},
    Message = base64:encode(term_to_binary(hello)),
    {error, invalid_send} = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"send">>, <<"from">> => PidA,
          <<"to">> => Target, <<"term">> => Message}),
    unregister(quota_receiver),
    Blocked ! stop,
    ok = beam2js_dist_broker:disconnect(Broker, SocketA),
    ok = beam2js_dist_broker:open_connection(Broker, SocketB),
    gen_server:stop(Broker),
    SocketA ! stop,
    SocketB ! stop.

slow_socket_queue_test(Parent) ->
    SocketA = spawn(fun() -> socket(Parent, slow_sender) end),
    SlowSocket = spawn(fun() -> receive stop -> ok end end),
    {ok, Broker} = beam2js_dist_broker:start_link(),
    {ok, NodeA} = beam2js_dist_broker:connect(Broker, SocketA),
    {ok, NodeB} = beam2js_dist_broker:connect(Broker, SlowSocket),
    From = address(NodeA, <<"1">>),
    To = address(NodeB, <<"2">>),
    ok = beam2js_dist_broker:command(Broker, SlowSocket,
        #{<<"type">> => <<"register">>, <<"pid">> => To}),
    Term = base64:encode(term_to_binary(hello)),
    lists:foreach(fun(_) ->
        ok = beam2js_dist_broker:command(Broker, SocketA,
            #{<<"type">> => <<"send">>, <<"from">> => From,
              <<"to">> => To, <<"term">> => Term})
    end, lists:seq(1, 300)),
    {message_queue_len, 257} = process_info(SlowSocket, message_queue_len),
    ok = beam2js_dist_broker:disconnect(Broker, SocketA),
    ok = beam2js_dist_broker:disconnect(Broker, SlowSocket),
    gen_server:stop(Broker),
    SocketA ! stop,
    SlowSocket ! stop.

address(Node, Id) ->
    #{<<"node">> => Node, <<"id">> => Id}.

server_receiver(Parent) ->
    receive
        stop -> ok;
        Message ->
            Parent ! {server_message, Message},
            server_receiver(Parent)
    end.

socket(Parent, Name) ->
    receive
        {dist_frame, Data} ->
            Parent ! {frame, Name, json:decode(Data)},
            socket(Parent, Name);
        stop ->
            ok
    end.

frame_type(Name) ->
    case frame(Name) of
        #{<<"type">> := Type} -> Type
    end.

frame(Name) ->
    receive
        {frame, Name, Value} -> Value
    after 1000 ->
        error({no_frame, Name})
    end.
