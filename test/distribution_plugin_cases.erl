-module(distribution_plugin_cases).
-export([run/0]).

run() ->
    {ok, InitialState} = distribution_demo_auth:init(undefined, #{}),
    Invalid = json:encode(#{<<"type">> => <<"hello">>,
                            <<"authentication">> => #{<<"username">> => <<"test-user">>,
                                                      <<"password">> => <<"wrong-password">>}}),
    {reply, {text, AuthenticationError}, InitialState} =
        distribution_demo_auth:handle_message({text, iolist_to_binary(Invalid)}, InitialState),
    #{<<"type">> := <<"authentication_error">>} = json:decode(AuthenticationError),
    Valid = json:encode(#{<<"type">> => <<"hello">>,
                          <<"authentication">> => #{<<"username">> => <<"test-user">>,
                                                    <<"password">> => <<"test-password">>}}),
    {pass, AuthenticatedState} = distribution_demo_auth:handle_message(
        {text, iolist_to_binary(Valid)}, InitialState),
    #{authenticated := true, user := <<"test-user">>} = AuthenticatedState,
    {pass, AuthenticatedState} = distribution_demo_auth:handle_message(
        {text, <<"{\"type\":\"send\"}">>}, AuthenticatedState),
    io:format("WebSocket auth plugin state and filtering verified~n"),
    ok.
