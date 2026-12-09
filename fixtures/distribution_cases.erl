-module(distribution_cases).
-export([ready/0, authenticate/0, send_to/2, receive_one/0, exit_on_stop/0, wait_down/0,
         monitor_and_stop/1, cancel_monitor/1,
         wait_linked/0, link_trap/2, link_unlink/1]).

ready() -> ok.

authenticate() ->
    ok = beam2js_dist:send({authenticate, 0, <<"test-user">>, <<"test-password">>}),
    receive
        {auth_reply, 0, {ok, _User}} -> ok;
        {auth_reply, 0, Other} -> {error, Other}
    after 5000 ->
        {error, timeout}
    end.

send_to(Pid, Message) -> Pid ! Message.

receive_one() ->
    receive Message -> Message after 10000 -> timeout end.

exit_on_stop() ->
    receive
        stop -> exit(custom);
        _ -> exit(unexpected_message)
    after 10000 ->
        exit(timeout)
    end.

wait_down() ->
    receive
        {'DOWN', _Reference, process, _Pid, Reason} -> Reason
    after 10000 ->
        timeout
    end.

monitor_and_stop(Pid) ->
    Reference = monitor(process, Pid),
    Pid ! stop,
    receive
        {'DOWN', Reference, process, Pid, Reason} -> Reason
    after 10000 ->
        timeout
    end.

cancel_monitor(Pid) ->
    Reference = monitor(process, Pid),
    true = demonitor(Reference, [flush]),
    Pid ! stop,
    receive
        {'DOWN', Reference, process, Pid, _Reason} -> leaked
    after 1000 ->
        clean
    end.

wait_linked() ->
    receive {linked, Pid} -> Pid after 5000 -> timeout end.

link_trap(Pid, Notify) ->
    process_flag(trap_exit, true),
    link(Pid),
    Notify ! {linked, self()},
    receive
        {'EXIT', Pid, Reason} -> Reason
    after 10000 ->
        timeout
    end.

link_unlink(Pid) ->
    process_flag(trap_exit, true),
    link(Pid),
    unlink(Pid),
    receive
        {'EXIT', Pid, _Reason} -> leaked
    after 1000 ->
        clean
    end.
