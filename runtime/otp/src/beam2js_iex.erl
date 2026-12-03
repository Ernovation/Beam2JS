-module(beam2js_iex).
-export([start/0, run/0, run_session/0]).

start() ->
    true = group_leader(self(), self()),
    Stderr = spawn(beam2js_user, server, []),
    true = register(standard_error, Stderr),
    {ok, Signals} = gen_event:start({local, erl_signal_server}),
    ok = application:set_env(kernel, shell_history, disabled),
    ok = application:set_env(elixir, ansi_enabled, true),
    ok = application:set_env(elixir, ansi_syntax_colors,
                             [{atom, cyan}, {binary, default_color},
                              {boolean, magenta}, {charlist, yellow},
                              {list, default_color}, {map, default_color},
                              {nil, magenta}, {number, yellow},
                              {string, green}, {tuple, default_color},
                              {variable, light_cyan}, {call, default_color},
                              {operator, default_color}]),
    ok = application:set_env(iex, colors, []),
    ok = application:set_env(iex, inspect, [{pretty, true}]),
    ok = application:set_env(iex, history_size, 20),
    ok = application:set_env(iex, default_prompt, <<"%prefix(%counter)>">>),
    ok = application:set_env(iex, alive_prompt, <<"%prefix(%node)%counter">>),
    ok = application:set_env(iex, auto_reload, false),
    ok = application:set_env(logger, handle_otp_reports, true),
    ok = application:set_env(logger, handle_sasl_reports, false),
    ok = application:set_env(logger, translators,
                             [{'Elixir.Logger.Translator', translate}]),
    ok = application:set_env(logger, metadata, []),
    ok = application:set_env(logger, truncate, 8096),
    ok = application:set_env(logger, utc_log, false),
    ok = application:set_env(stdlib, shell_slogan, <<>>),
    Driver = user_drv:start(#{initial_shell => {?MODULE, run, []}}),
    true = is_pid(Driver),
    User = whereis(user),
    true = is_pid(User),
    [group_leader(User, Pid) ||
        Pid <- [User, Stderr, Signals, Driver,
                whereis(user_drv_reader), whereis(user_drv_writer)],
        is_pid(Pid)],
    Driver.

run() ->
    spawn(?MODULE, run_session, []).

run_session() ->
    run_iex().

run_iex() ->
    {ok, _ElixirSupervisor, _Config} = elixir:start(normal, []),
    {ok, _LoggerServer} = logger_server:start_link(),
    {ok, _LoggerSup} = logger_sup:start_link(),
    {ok, _LoggerAppSup, _Revert} = 'Elixir.Logger.App':start(normal, []),
    {ok, _IExSupervisor} = 'Elixir.IEx.App':start(normal, []),
    'Elixir.IEx.Server':run([]).
