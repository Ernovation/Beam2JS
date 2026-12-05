-module(distribution_demo_auth).
-behaviour(beam2js_dist_ws_plugin).

-export([init/2, handle_message/2]).

init(_Req, _Options) ->
    case {os:getenv("BEAM2JS_DIST_USERNAME"), os:getenv("BEAM2JS_DIST_PASSWORD")} of
        {Username, Password} when is_list(Username), is_list(Password),
                                  Username =/= [], Password =/= [] ->
            UsernameBin = unicode:characters_to_binary(Username),
            PasswordHash = crypto:hash(sha256, unicode:characters_to_binary(Password)),
            {ok, #{authenticated => false, expected_username => UsernameBin,
                   expected_password_hash => PasswordHash}};
        _ ->
            {error, distribution_credentials_not_configured}
    end.

handle_message({text, Data}, #{authenticated := false} = State) ->
    case authentication(Data) of
        {ok, Username, Password} ->
            ExpectedUsername = maps:get(expected_username, State),
            ExpectedPasswordHash = maps:get(expected_password_hash, State),
            PasswordHash = crypto:hash(sha256, Password),
            case Username =:= ExpectedUsername andalso
                 crypto:hash_equals(ExpectedPasswordHash, PasswordHash) of
                true ->
                    AuthenticatedState = maps:remove(expected_username,
                        maps:remove(expected_password_hash, State)),
                    {pass, AuthenticatedState#{authenticated := true, user => Username}};
                false ->
                    ErrorFrame = iolist_to_binary(json:encode(
                        #{<<"type">> => <<"authentication_error">>,
                          <<"reason">> => <<"authentication_failed">>})),
                    {reply, {text, ErrorFrame}, State}
            end;
        error ->
            {close, 1008, <<"authentication required">>, State}
    end;
handle_message(_Frame, #{authenticated := true} = State) ->
    {pass, State};
handle_message(_Frame, State) ->
    {close, 1008, <<"authentication required">>, State}.

authentication(Data) ->
    try json:decode(Data) of
        #{<<"type">> := <<"hello">>,
          <<"authentication">> := #{<<"username">> := Username,
                                     <<"password">> := Password}}
                when is_binary(Username), is_binary(Password) ->
            {ok, Username, Password};
        _ ->
            error
    catch
        error:badarg -> error
    end.
