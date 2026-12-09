-module(beam2js_dist_ws_plugin).

-export_type([state/0, decision/0]).

-type state() :: term().
-type client_pid() :: #{node := binary(), id := non_neg_integer()}.
-type reply_frame() :: {text, iodata()} | {binary, iodata()} | ping | pong.
-type decision() ::
    {send, client_pid(), term(), state()} |
    {accept, client_pid(), term(), state()} |
    {pass, state()} |
    {block, state()} |
    {reply, reply_frame(), state()} |
    {close, 1000..4999, binary(), state()}.

-callback init(term(), term()) -> {ok, state()} | {error, term()}.

%% Before admission, handle_message/2 receives
%% {application_request, ClientPidAddress, Term}. Return {send, To, Term, State}
%% to send an application message while keeping the session pending, or
%% {accept, To, Term, State} to send a message and admit the node. After
%% admission, the plugin receives the raw WebSocket frames as before.
-callback handle_message(term(), state()) -> decision().
