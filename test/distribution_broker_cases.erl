-module(distribution_broker_cases).
-export([run/0]).

run() ->
    Parent = self(),
    SocketA = spawn(fun() -> socket(Parent, a) end),
    SocketB = spawn(fun() -> socket(Parent, b) end),
    {ok, Broker} = beam2js_dist_broker:start_link(),
    {ok, NodeA} = beam2js_dist_broker:connect(Broker, SocketA),
    {ok, NodeB} = beam2js_dist_broker:connect(Broker, SocketB),
    32 = byte_size(NodeA),
    32 = byte_size(NodeB),
    false = NodeA =:= NodeB,
    PidA = address(NodeA, <<"1">>),
    PidB = address(NodeB, <<"2">>),
    Ref = address(NodeA, <<"3">>),
    ok = beam2js_dist_broker:command(Broker, SocketA,
        #{<<"type">> => <<"register">>, <<"pid">> => PidA}),
    <<"registered">> = frame_type(a),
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
    io:format("Broker routing, link/monitor cleanup, and unlink verified~n"),
    ok.

address(Node, Id) ->
    #{<<"node">> => Node, <<"id">> => Id}.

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
