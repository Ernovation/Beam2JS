-module(distribution_demo).
-export([receive_message/0, monitor_peer/1, link_peer/1]).

receive_message() ->
    Element = dom:element_by_id(<<"messages">>),
    receive_message(Element).

receive_message(Element) ->
    receive
        {chat, _Sender, Text} ->
            dom:append_text(Element, <<"Received: ">>),
            dom:append_text(Element, Text),
            dom:append_text(Element, <<"\n">>),
            receive_message(Element)
    end.

monitor_peer(Pid) ->
    Reference = monitor(process, Pid),
    receive
        {'DOWN', Reference, process, Pid, Reason} -> {down, Reason}
    end.

link_peer(Pid) ->
    process_flag(trap_exit, true),
    link(Pid),
    receive
        {'EXIT', Pid, Reason} -> {exit, Reason}
    end.
