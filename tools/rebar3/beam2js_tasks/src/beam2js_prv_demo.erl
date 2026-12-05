%% rebar3 demo NAME: builds the examples and runs one of them. The browser
%% and server demos start beam2js serve; stop them with Ctrl-C.
-module(beam2js_prv_demo).
-export([init/1, do/1, format_error/1]).

init(State) ->
    Provider = beam2js_tasks:provider(?MODULE, [
        {name, demo},
        {deps, [otplib, examples]},
        {example, "rebar3 demo browser --port 8000"},
        {opts, [{example, undefined, undefined, string,
                "all, sudoku, browser, gomoku, distribution, server, shell, iex or crypto"},
                {port, $p, "port", {integer, 8080}, "TCP port of the web server"},
                {ip, $i, "ip", {string, "127.0.0.1"}, "Listening address of the web server"},
                {websocket_plugin, undefined, "websocket-plugin", string,
                 "Trusted Erlang WebSocket authentication plugin module"}]},
        {short_desc, "Run an example or serve all browser examples."},
        {desc, "Builds the examples and runs one. sudoku prints a solved puzzle with Node.js; "
               "all starts a server with a landing page for every browser example; browser, gomoku, distribution, server, shell, iex and crypto start beam2js serve for the page at /examples/NAME/ "
               "until stopped with Ctrl-C."}]),
    {ok, rebar_state:add_provider(State, Provider)}.

do(State) ->
    {Options, _} = rebar_state:command_parsed_args(State),
    case proplists:get_value(example, Options) of
        "all" ->
            Args = ["serve", "--port", integer_to_list(proplists:get_value(port, Options)),
                    "--ip", proplists:get_value(ip, Options), "--module-root", "/modules/",
                    "--pa", "_build/browser", "--pa", "_build/gomoku",
                    "--pa", "_build/distribution", "--pa", "_build/server", "--pa", "_build/sudoku",
                    "--pa", "_build/crypto", "--pa", "_build/iex",
                    "--nif-dir", "runtime/otp/lib"] ++ websocket_plugin_args("all", Options),
            ok_state(State, beam2js_tasks:run(State, beam2js_tasks:compiler(State), Args,
                                               page_announcer("examples/")));
        "sudoku" ->
            Args = ["serve", "--port", integer_to_list(proplists:get_value(port, Options)),
                    "--ip", proplists:get_value(ip, Options) | serve_args("sudoku")],
            ok_state(State, beam2js_tasks:run(State, beam2js_tasks:compiler(State), Args,
                                               page_announcer("examples/sudoku/")));
        Name when Name =:= "browser"; Name =:= "distribution";
                   Name =:= "gomoku"; Name =:= "server"; Name =:= "shell";
                   Name =:= "iex"; Name =:= "crypto" ->
            Args = ["serve", "--port", integer_to_list(proplists:get_value(port, Options)),
                    "--ip", proplists:get_value(ip, Options)] ++ serve_args(Name) ++
                   websocket_plugin_args(Name, Options),
            Page = "examples/" ++ Name ++ "/",
            ok_state(State, beam2js_tasks:run(State, beam2js_tasks:compiler(State), Args,
                                               page_announcer(Page)));
        undefined ->
            {error, {?MODULE, missing}};
        Other ->
            {error, {?MODULE, {unknown, Other}}}
    end.

format_error(missing) ->
    "Name the example to run: rebar3 demo all|sudoku|browser|gomoku|distribution|server|shell|iex|crypto";
format_error({unknown, Name}) ->
    io_lib:format("Unknown example ~ts; choose all, sudoku, browser, gomoku, distribution, server, shell, iex or crypto", [Name]);
format_error(Reason) ->
    beam2js_tasks:format_error(Reason).

serve_args("browser") -> ["--pa", "_build/browser", "--module-root", "/modules/",
                           "--nif-dir", "runtime/otp/lib"];
serve_args("gomoku") -> ["--pa", "_build/gomoku", "--module-root", "/modules/",
                          "--nif-dir", "runtime/otp/lib"];
serve_args("distribution") ->
    ["--pa", "_build/distribution", "--module-root", "/modules/",
     "--nif-dir", "runtime/otp/lib"];
serve_args("sudoku") -> ["--pa", "_build/sudoku"];
serve_args("server") -> ["--pa", "_build/server"];
serve_args("crypto") -> ["--pa", "_build/crypto", "--module-root", "/modules/",
                          "--nif-dir", "runtime/otp/lib"];
serve_args("shell") -> [];
serve_args("iex") -> ["--pa", "_build/iex", "--module-root", "/modules/"].

websocket_plugin_args(Name, Options) when Name =:= "all"; Name =:= "distribution" ->
    Plugin = proplists:get_value(websocket_plugin, Options, "distribution_demo_auth"),
    ["--websocket-plugin", Plugin];
websocket_plugin_args(_Name, _Options) ->
    [].

ok_state(State, ok) -> {ok, State};
ok_state(_State, Error) -> Error.

%% Prints the demo page's URL once the server reports its address.
page_announcer(Page) ->
    fun(Data) ->
        case get(beam2js_demo_announced) =:= undefined andalso
             re:run(Data, "Serving on (http://\\S+/)", [{capture, all_but_first, list}]) of
            {match, [Base]} ->
                put(beam2js_demo_announced, true),
                io:format("Open ~ts~ts (Ctrl-C to stop)~n", [Base, Page]);
            _ ->
                ok
        end
    end.
