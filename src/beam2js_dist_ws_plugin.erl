-module(beam2js_dist_ws_plugin).

-export_type([state/0, decision/0]).

-type state() :: term().
-type reply_frame() :: {text, iodata()} | {binary, iodata()} | ping | pong.
-type decision() ::
    {pass, state()} |
    {block, state()} |
    {reply, reply_frame(), state()} |
    {close, 1000..4999, binary(), state()}.

-callback init(term(), term()) -> {ok, state()} | {error, term()}.
-callback handle_message(term(), state()) -> decision().
