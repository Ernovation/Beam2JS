-module(beam2js_dist).

-export([authenticate/2, await_registration/1, pid_to_token/1, token_to_pid/1]).

-spec authenticate(binary(), binary()) -> ok | {error, authentication_failed}.
authenticate(_Username, _Password) ->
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
