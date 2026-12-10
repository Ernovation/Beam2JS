-module(perf_workloads).
-export([run/2, worker/1, linked_worker/0, monitor_worker/0]).

run(arithmetic, N) -> arithmetic(N, 0);
run(recursive, N) -> fib(N);
run(list, N) ->
    Values = lists:seq(1, N),
    lists:sum(lists:reverse(Values)) + length(Values);
run(tuple, N) -> tuple_loop(N, {0, 0, 0, 0, 0, 0, 0, 0,
                               0, 0, 0, 0, 0, 0, 0, 0,
                               0, 0, 0, 0, 0, 0, 0, 0,
                               0, 0, 0, 0, 0, 0, 0, 0}, 0);
run(map, N) -> map_loop(N, #{}, 0);
run(map_growth, N) -> map_growth(N, #{}, 0);
run(map_growth_ascending, N) -> map_growth_ascending(N, 1, #{}, 0);
run(binary, N) ->
    Bytes = << <<(I band 255)>> || I <- lists:seq(1, N) >>,
    binary_sum(Bytes, 0);
run(matching, N) -> matching_loop(N, 0);
run(process, N) ->
    Parent = self(),
    spawn_workers(N, Parent),
    collect_workers(N, 0);
run(link, N) ->
    process_flag(trap_exit, true),
    link_workers(N, 0);
run(monitor, N) -> monitor_workers(N, 0);
run(selective_receive, N) ->
    Self = self(),
    send_noise(N, Self),
    Self ! {wanted, N},
    receive {wanted, Value} -> Value
    end.

arithmetic(0, Acc) -> Acc;
arithmetic(N, Acc) -> arithmetic(N - 1, (Acc + N) band 16#FFFFFFFF).

fib(0) -> 0;
fib(1) -> 1;
fib(N) -> fib(N - 1) + fib(N - 2).

tuple_loop(0, Tuple, Acc) -> tuple_size(Tuple) + Acc;
tuple_loop(N, Tuple, Acc) ->
    Index = N rem 32 + 1,
    Updated = setelement(Index, Tuple, N),
    tuple_loop(N - 1, Updated, Acc + element(Index, Updated)).

map_loop(0, Map, Acc) -> maps:size(Map) + Acc;
map_loop(N, Map, Acc) ->
    Key = N rem 64,
    Updated = Map#{Key => N},
    map_loop(N - 1, Updated, Acc + maps:get(Key, Updated)).

map_growth(0, Map, Acc) -> maps:size(Map) + Acc;
map_growth(N, Map, Acc) ->
    Updated = Map#{N => N},
    map_growth(N - 1, Updated, Acc + maps:get(N, Updated)).

map_growth_ascending(0, _, Map, Acc) -> maps:size(Map) + Acc;
map_growth_ascending(Count, Key, Map, Acc) ->
    Updated = Map#{Key => Key},
    map_growth_ascending(Count - 1, Key + 1, Updated, Acc + maps:get(Key, Updated)).

binary_sum(<<Byte, Rest/binary>>, Acc) -> binary_sum(Rest, Acc + Byte);
binary_sum(<<>>, Acc) -> Acc.

matching_loop(0, Acc) -> Acc;
matching_loop(N, Acc) ->
    Term = case N rem 4 of
        0 -> {a, N};
        1 -> {b, N};
        2 -> [N];
        _ -> N
    end,
    Value = case Term of
        {a, V} -> V;
        {b, V} -> V + 1;
        [V] -> V + 2;
        _ -> N + 3
    end,
    matching_loop(N - 1, Acc + Value).

spawn_workers(0, _) -> ok;
spawn_workers(N, Parent) ->
    erlang:spawn(?MODULE, worker, [Parent]),
    spawn_workers(N - 1, Parent).

worker(Parent) -> Parent ! done.

linked_worker() -> ok.

monitor_worker() -> ok.

collect_workers(0, Acc) -> Acc;
collect_workers(N, Acc) ->
    receive
        done -> collect_workers(N - 1, Acc + 1)
    end.

link_workers(0, Acc) -> Acc;
link_workers(N, Acc) ->
    Pid = erlang:spawn_link(?MODULE, linked_worker, []),
    receive
        {'EXIT', Pid, normal} -> link_workers(N - 1, Acc + 1)
    end.

monitor_workers(0, Acc) -> Acc;
monitor_workers(N, Acc) ->
    {Pid, Reference} = erlang:spawn_monitor(?MODULE, monitor_worker, []),
    receive
        {'DOWN', Reference, process, Pid, normal} -> monitor_workers(N - 1, Acc + 1)
    end.

send_noise(0, _) -> ok;
send_noise(N, Self) ->
    Self ! noise,
    send_noise(N - 1, Self).
