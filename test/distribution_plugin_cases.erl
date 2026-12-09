-module(distribution_plugin_cases).
-export([run/0]).

run() ->
    {ok, InitialState} = distribution_demo_auth:init(undefined, #{}),
    ClientPid = #{node => <<"0123456789abcdef0123456789abcdef">>, id => 7},
    {send, ClientPid, {auth_reply, 0, {error, authentication_failed}}, InitialState} =
        distribution_demo_auth:handle_message(
            {application_request, ClientPid,
             {authenticate, 0, <<"test-user">>, <<"wrong-password">>}}, InitialState),
    {accept, ClientPid, {auth_reply, 1, {ok, <<"test-user">>}}, AuthenticatedState} =
        distribution_demo_auth:handle_message(
            {application_request, ClientPid,
             {authenticate, 1, <<"test-user">>, <<"test-password">>}}, InitialState),
    #{authenticated := true, user := <<"test-user">>} = AuthenticatedState,
    {pass, AuthenticatedState} = distribution_demo_auth:handle_message(
        {text, <<"{\"type\":\"send\"}">>}, AuthenticatedState),
    io:format("WebSocket application message plugin verified~n"),
    ok.
