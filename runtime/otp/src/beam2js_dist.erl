-module(beam2js_dist).

-export([send/1, await_registration/1, pid_to_token/1, token_to_pid/1, term_depth/1]).

-spec send(term()) -> ok.
send(_Message) ->
    erlang:error(beam2js_only).

-spec await_registration(pid()) -> ok.
await_registration(_Pid) ->
    erlang:error(beam2js_only).

-spec pid_to_token(pid()) -> binary().
pid_to_token(_Pid) ->
    erlang:error(beam2js_only).

-spec token_to_pid(binary()) -> pid().
token_to_pid(_Token) ->
    erlang:error(beam2js_only).

-spec term_depth(term()) -> non_neg_integer().
term_depth(Term) ->
    beam2js_etf:term_depth(Term).
