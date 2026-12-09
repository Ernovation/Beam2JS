-module(beam2js_server).
-behaviour(gen_server).

%% Serves BEAM modules to browsers as JavaScript, compiling them on request.
%% A GET for <module_root><Module>.mjs compiles the module's .beam file;
%% <module_root><Name>.nif.mjs serves a JavaScript NIF file unchanged.

-export([start/1, start_link/1, stop/1, port/1, main/1]).
-export([init/1, handle_call/3, handle_cast/2, handle_info/2, terminate/2]).
-export([init/2, static_mimetype/1]).

-include_lib("kernel/include/file.hrl").

-define(JS, "text/javascript; charset=utf-8").
-define(MAX_NAME, 255).
-define(MAX_DISTRIBUTION_TERM_SIZE, 1048576).
-define(DEFAULT_DISTRIBUTION_TERM_DEPTH, 64).
-define(MAX_DISTRIBUTION_TERM_DEPTH, 256).
-define(DEFAULT_DISTRIBUTION_CONNECTIONS, 1000).
-define(DEFAULT_DISTRIBUTION_PROCESSES_PER_CONNECTION, 1000).
-define(DEFAULT_DISTRIBUTION_MESSAGES_PER_MINUTE, 120).
-define(DEFAULT_DISTRIBUTION_BYTES_PER_MINUTE, 4194304).
-define(DEFAULT_DISTRIBUTION_SERVER_MAILBOX, 1000).

-type option() ::
    {port, inet:port_number()} |
    {ip, inet:ip_address()} |
    {max_distribution_term_size, 1..1048576} |
    {max_distribution_term_depth, 0..256} |
    {max_distribution_connections, 1..100000} |
    {max_distribution_processes_per_connection, 1..100000} |
    {max_distribution_messages_per_minute, 1..1000000} |
    {max_distribution_bytes_per_minute, 1..1073741824} |
    {max_distribution_server_mailbox, 1..100000} |
    {module_root, string()} |
    {websocket_plugin, module()} |
    {websocket_plugin_options, term()} |
    {beam_dirs, code_path | [file:filename()]} |
    {nif_dirs, [file:filename()]} |
    {document_root, file:filename() | undefined}.
-export_type([option/0]).

%% Public API

-spec start([option()] | #{atom() => term()}) -> {ok, pid()} | {error, term()}.
start(Options) -> gen_server:start(?MODULE, normalize(Options), []).

-spec start_link([option()] | #{atom() => term()}) -> {ok, pid()} | {error, term()}.
start_link(Options) -> gen_server:start_link(?MODULE, normalize(Options), []).

stop(Server) -> gen_server:stop(Server).

-spec port(pid()) -> inet:port_number().
port(Server) -> gen_server:call(Server, port).

%% Command line: beam2js serve [Options]
main(Args) ->
    case parse_args(Args, #{beam_dirs => [], nif_dirs => [], code_paths => [],
                            document_root => ".",
                            websocket_plugin_name => undefined,
                            max_distribution_term_size => 1048576,
                            max_distribution_term_depth => ?DEFAULT_DISTRIBUTION_TERM_DEPTH,
                            max_distribution_connections => ?DEFAULT_DISTRIBUTION_CONNECTIONS,
                            max_distribution_processes_per_connection =>
                                ?DEFAULT_DISTRIBUTION_PROCESSES_PER_CONNECTION,
                            max_distribution_messages_per_minute =>
                                ?DEFAULT_DISTRIBUTION_MESSAGES_PER_MINUTE,
                            max_distribution_bytes_per_minute =>
                                ?DEFAULT_DISTRIBUTION_BYTES_PER_MINUTE,
                            max_distribution_server_mailbox =>
                                ?DEFAULT_DISTRIBUTION_SERVER_MAILBOX}) of
        {ok, #{beam_dirs := BeamDirs, code_paths := Paths} = Parsed} ->
            ok = code:add_pathsa(lists:reverse(Paths)),
            PluginName = maps:get(websocket_plugin_name, Parsed),
            BaseOptions = (maps:remove(websocket_plugin_name,
                                      maps:remove(code_paths, Parsed)))#{
                beam_dirs => case BeamDirs of [] -> code_path; _ -> lists:reverse(BeamDirs) end,
                nif_dirs => lists:reverse(maps:get(nif_dirs, Parsed))},
            Options = case PluginName of
                undefined -> BaseOptions;
                Name -> BaseOptions#{websocket_plugin => list_to_atom(Name)}
            end,
            case start(Options) of
                {ok, Server} ->
                    #{ip := Ip, module_root := Root} = normalize(Options),
                    io:format("Serving on http://~s:~B/ (modules under http://~s:~B~s)~n",
                              [inet:ntoa(Ip), port(Server), inet:ntoa(Ip), port(Server), Root]),
                    Ref = monitor(process, Server),
                    receive {'DOWN', Ref, process, Server, _} -> erlang:halt(1) end;
                {error, Reason} ->
                    io:format(standard_error, "beam2js serve: ~tp~n", [Reason]),
                    erlang:halt(1)
            end;
        {error, Message} ->
            io:format(standard_error, "beam2js serve: ~ts~n~ts", [Message, usage()]),
            erlang:halt(2)
    end.

usage() ->
    "usage: beam2js serve [--port N] [--ip ADDRESS] [--root DIR | --no-root]\n"
    "                     [--module-root PATH] [--beam-dir DIR]... [--nif-dir DIR]...\n"
    "                     [--pa DIR]... [--websocket-plugin MODULE]\n"
    "                     [--max-distribution-term-size BYTES]\n"
    "                     [--max-distribution-term-depth LEVELS]\n"
    "                     [--max-distribution-connections COUNT]\n"
    "                     [--max-distribution-processes-per-connection COUNT]\n"
    "                     [--max-distribution-messages-per-minute COUNT]\n"
    "                     [--max-distribution-bytes-per-minute BYTES]\n"
    "                     [--max-distribution-server-mailbox COUNT]\n".

parse_args([], Acc) -> {ok, Acc};
parse_args(["--port", Port | Rest], Acc) ->
    case string:to_integer(Port) of
        {N, ""} when N >= 0, N =< 65535 -> parse_args(Rest, Acc#{port => N});
        _ -> {error, "invalid port " ++ Port}
    end;
parse_args(["--ip", Ip | Rest], Acc) ->
    case inet:parse_address(Ip) of
        {ok, Address} -> parse_args(Rest, Acc#{ip => Address});
        _ -> {error, "invalid address " ++ Ip}
    end;
parse_args(["--max-distribution-term-size", Size | Rest], Acc) ->
    case string:to_integer(Size) of
        {N, ""} when N > 0, N =< ?MAX_DISTRIBUTION_TERM_SIZE ->
            parse_args(Rest, Acc#{max_distribution_term_size => N});
        _ -> {error, "invalid maximum distribution term size " ++ Size}
    end;
parse_args(["--max-distribution-term-depth", Depth | Rest], Acc) ->
    case string:to_integer(Depth) of
        {N, ""} when N >= 0, N =< ?MAX_DISTRIBUTION_TERM_DEPTH ->
            parse_args(Rest, Acc#{max_distribution_term_depth => N});
        _ -> {error, "invalid maximum distribution term depth " ++ Depth}
    end;
parse_args(["--max-distribution-connections", Count | Rest], Acc) ->
    parse_bounded_option(Count, 1, 100000, max_distribution_connections, Rest, Acc);
parse_args(["--max-distribution-processes-per-connection", Count | Rest], Acc) ->
    parse_bounded_option(Count, 1, 100000,
                         max_distribution_processes_per_connection, Rest, Acc);
parse_args(["--max-distribution-messages-per-minute", Count | Rest], Acc) ->
    parse_bounded_option(Count, 1, 1000000,
                         max_distribution_messages_per_minute, Rest, Acc);
parse_args(["--max-distribution-bytes-per-minute", Bytes | Rest], Acc) ->
    parse_bounded_option(Bytes, 1, 1073741824,
                         max_distribution_bytes_per_minute, Rest, Acc);
parse_args(["--max-distribution-server-mailbox", Count | Rest], Acc) ->
    parse_bounded_option(Count, 1, 100000,
                         max_distribution_server_mailbox, Rest, Acc);
parse_args(["--websocket-plugin", Name | Rest], Acc)
        when is_list(Name), length(Name) > 0, length(Name) =< ?MAX_NAME ->
    parse_args(Rest, Acc#{websocket_plugin_name => Name});
parse_args(["--root", Dir | Rest], Acc) -> parse_args(Rest, Acc#{document_root => Dir});
parse_args(["--no-root" | Rest], Acc) -> parse_args(Rest, Acc#{document_root => undefined});
parse_args(["--module-root", Path | Rest], Acc) -> parse_args(Rest, Acc#{module_root => Path});
parse_args(["--beam-dir", Dir | Rest], #{beam_dirs := Dirs} = Acc) ->
    parse_args(Rest, Acc#{beam_dirs := [Dir | Dirs]});
parse_args(["--nif-dir", Dir | Rest], #{nif_dirs := Dirs} = Acc) ->
    parse_args(Rest, Acc#{nif_dirs := [Dir | Dirs]});
parse_args(["--pa", Dir | Rest], #{code_paths := Dirs} = Acc) ->
    parse_args(Rest, Acc#{code_paths := [Dir | Dirs]});
parse_args([Arg | _], _) -> {error, "unexpected argument " ++ Arg}.

parse_bounded_option(Value, Minimum, Maximum, Key, Rest, Acc) ->
    case string:to_integer(Value) of
        {N, ""} when N >= Minimum, N =< Maximum -> parse_args(Rest, Acc#{Key => N});
        _ -> {error, "invalid value " ++ Value}
    end.

normalize(Options) when is_list(Options) -> normalize(maps:from_list(Options));
normalize(Options) when is_map(Options) ->
    Root0 = maps:get(module_root, Options, "/modules/"),
    Root1 = case Root0 of "/" ++ _ -> Root0; _ -> "/" ++ Root0 end,
    Root = case lists:last(Root1) of $/ -> Root1; _ -> Root1 ++ "/" end,
    Abs = fun(Dirs) -> [filename:absname(Dir) || Dir <- Dirs] end,
    #{port => maps:get(port, Options, 8080),
      ip => maps:get(ip, Options, {127, 0, 0, 1}),
      max_distribution_term_size =>
          maps:get(max_distribution_term_size, Options, ?MAX_DISTRIBUTION_TERM_SIZE),
      max_distribution_term_depth =>
          maps:get(max_distribution_term_depth, Options, ?DEFAULT_DISTRIBUTION_TERM_DEPTH),
      max_distribution_connections =>
          maps:get(max_distribution_connections, Options, ?DEFAULT_DISTRIBUTION_CONNECTIONS),
      max_distribution_processes_per_connection =>
          maps:get(max_distribution_processes_per_connection, Options,
                   ?DEFAULT_DISTRIBUTION_PROCESSES_PER_CONNECTION),
      max_distribution_messages_per_minute =>
          maps:get(max_distribution_messages_per_minute, Options,
                   ?DEFAULT_DISTRIBUTION_MESSAGES_PER_MINUTE),
      max_distribution_bytes_per_minute =>
          maps:get(max_distribution_bytes_per_minute, Options,
                   ?DEFAULT_DISTRIBUTION_BYTES_PER_MINUTE),
      max_distribution_server_mailbox =>
          maps:get(max_distribution_server_mailbox, Options,
                   ?DEFAULT_DISTRIBUTION_SERVER_MAILBOX),
      module_root => Root,
      websocket_plugin => maps:get(websocket_plugin, Options, undefined),
      websocket_plugin_options => maps:get(websocket_plugin_options, Options, #{}),
      beam_dirs => case maps:get(beam_dirs, Options, code_path) of
                       code_path -> code_path;
                       Dirs when is_list(Dirs) -> Abs(Dirs)
                   end,
      nif_dirs => Abs(maps:get(nif_dirs, Options, [])),
      document_root => case maps:get(document_root, Options, undefined) of
                           undefined -> undefined;
                           Dir -> filename:absname(Dir)
                       end}.

%% gen_server

init(#{port := Port, ip := Ip, max_distribution_term_size := MaxTermSize,
       max_distribution_term_depth := MaxTermDepth} = Options) ->
    process_flag(trap_exit, true),
    case {validate_distribution_limits(Options),
          validate_websocket_plugin(maps:get(websocket_plugin, Options))} of
        {ok, ok} -> start_server(Port, Ip, MaxTermSize, MaxTermDepth, Options);
        {{error, Reason}, _} -> {stop, Reason};
        {_, {error, Reason}} -> {stop, Reason}
    end.

start_server(Port, Ip, MaxTermSize, MaxTermDepth, Options) ->
    case application:ensure_all_started(cowboy) of
        {ok, _} ->
            Cache = ets:new(?MODULE, [set, public, {read_concurrency, true}]),
            BrokerOptions = (maps:with(
                [max_distribution_connections, max_distribution_processes_per_connection,
                 max_distribution_server_mailbox], Options))#{
                    max_distribution_term_size => MaxTermSize,
                    max_distribution_term_depth => MaxTermDepth},
            case beam2js_dist_broker:start_link(BrokerOptions) of
                {ok, Broker} ->
                    BrokerRef = monitor(process, Broker),
                    State = Options#{cache => Cache, broker => Broker},
                    Dispatch = cowboy_router:compile(
                        [{'_',[{"/dist", beam2js_dist_ws, State},
                               {"/[...]", ?MODULE, State}]}]),
                    Ref = make_ref(),
                    Transport = [{port, Port}, {ip, Ip}],
                    Protocol = #{env => #{dispatch => Dispatch}},
                    case cowboy:start_clear(Ref, Transport, Protocol) of
                        {ok, Listener} ->
                            monitor(process, Listener),
                            {ok, State#{listener => Listener, listener_ref => Ref,
                                        broker_ref => BrokerRef}};
                        {error, Reason} ->
                            gen_server:stop(Broker),
                            {stop, Reason}
                    end;
                {error, Reason} -> {stop, Reason}
            end;
        {error, Reason} -> {stop, Reason}
    end.

validate_distribution_limits(Options) ->
    Limits = [{max_distribution_term_size, 1, ?MAX_DISTRIBUTION_TERM_SIZE},
              {max_distribution_term_depth, 0, ?MAX_DISTRIBUTION_TERM_DEPTH},
              {max_distribution_connections, 1, 100000},
              {max_distribution_processes_per_connection, 1, 100000},
              {max_distribution_messages_per_minute, 1, 1000000},
              {max_distribution_bytes_per_minute, 1, 1073741824},
              {max_distribution_server_mailbox, 1, 100000}],
    case lists:all(fun({Key, Minimum, Maximum}) ->
        Value = maps:get(Key, Options),
        is_integer(Value) andalso Value >= Minimum andalso Value =< Maximum
    end, Limits) of
        true -> ok;
        false -> {error, invalid_distribution_limits}
    end.

validate_websocket_plugin(undefined) ->
    ok;
validate_websocket_plugin(Module) when is_atom(Module) ->
    case code:ensure_loaded(Module) of
        {module, Module} ->
            case erlang:function_exported(Module, init, 2) andalso
                 erlang:function_exported(Module, handle_message, 2) of
                true -> ok;
                false -> {error, {invalid_websocket_plugin, Module}}
            end;
        {error, Reason} -> {error, {websocket_plugin_not_found, Module, Reason}}
    end;
validate_websocket_plugin(_) ->
    {error, invalid_websocket_plugin}.

handle_call(port, _From, #{listener_ref := Ref} = State) ->
    {reply, ranch:get_port(Ref), State}.

handle_cast(_Message, State) -> {noreply, State}.

handle_info({'DOWN', _, process, Listener, Reason}, #{listener := Listener} = State) ->
    {stop, Reason, maps:remove(listener, State)};
handle_info({'DOWN', Ref, process, Broker, Reason},
            #{broker := Broker, broker_ref := Ref} = State) ->
    {stop, Reason, State};
handle_info(_Message, State) -> {noreply, State}.

terminate(_Reason, #{listener_ref := Ref, broker := Broker}) ->
    cowboy:stop_listener(Ref),
    case is_process_alive(Broker) of
        true -> gen_server:stop(Broker);
        false -> ok
    end;
terminate(_Reason, _State) -> ok.

%% Cowboy handler callback

init(Req, State) ->
    Method = binary_to_list(cowboy_req:method(Req)),
    Path = binary_to_list(cowboy_req:path(Req)),
    Uri = case cowboy_req:qs(Req) of
        <<>> -> Path;
        Query -> Path ++ "?" ++ binary_to_list(Query)
    end,
    case Method of
        "GET" -> handle_request(Req, Method, Path, Uri, State);
        "HEAD" -> handle_request(Req, Method, Path, Uri, State);
        _ ->
            case maps:get(document_root, State) of
                undefined -> reply(Req, Method, not_found(), State);
                _ -> serve_static(Req, Method, Path, State)
            end
    end.

handle_request(Req, Method, Path, Uri, State) ->
    case metadata_request(Uri) of
        none ->
            case route(Path, State) of
                {response, Result} -> reply(Req, Method, Result, State);
                static -> serve_static(Req, Method, Path, State)
            end;
        Operation ->
            Result = file_metadata(Operation, Path, State),
            reply(Req, Method, Result, State)
    end.

%% Optional filesystem metadata for browser prim_file. Ordinary file content
%% is still fetched at its normal URL; this never reads outside the static root.
metadata_request(Uri) ->
    case uri_string:parse(Uri) of
        #{query := Query} ->
            case Query of
                "beam2js=stat" -> stat;
                "beam2js=list" -> list;
                _ -> none
            end;
        _ -> none
    end.

file_metadata(_, _, #{document_root := undefined}) ->
    not_found();
file_metadata(Operation, Path, #{document_root := Root}) ->
    case static_file(Path, Root) of
        {ok, File} -> metadata_result(Operation, File);
        error -> not_found()
    end.

static_file("/" ++ Encoded, Root) ->
    try
        Decoded = unicode:characters_to_list(uri_string:percent_decode(unicode:characters_to_binary(Encoded))),
        false = lists:any(fun(C) -> C =:= 0 orelse C =:= $\\ end, Decoded),
        Relative = filelib:safe_relative_path(Decoded, Root),
        true = Relative =/= unsafe,
        {ok, filename:join(Root, Relative)}
    catch
        error:badarg -> error;
        error:{badmatch, _} -> error
    end;
static_file(_, _) ->
    error.

metadata_result(stat, File) ->
    case file:read_file_info(File, [{time, posix}]) of
        {ok, Info} ->
            metadata_json(#{size => Info#file_info.size, type => Info#file_info.type,
                            atime => Info#file_info.atime, mtime => Info#file_info.mtime,
                            ctime => Info#file_info.ctime, mode => Info#file_info.mode});
        {error, Reason} -> metadata_error(Reason)
    end;
metadata_result(list, File) ->
    case file:list_dir(File) of
        {ok, Names} ->
            metadata_json(lists:sort([unicode:characters_to_binary(Name) || Name <- Names]));
        {error, Reason} -> metadata_error(Reason)
    end.

metadata_json(Value) ->
    {200, "application/vnd.beam2js.file+json", iolist_to_binary(json:encode(Value))}.

metadata_error(Reason) ->
    Code = case Reason of enoent -> 404; eacces -> 403; _ -> 400 end,
    {Code, "application/vnd.beam2js.file+json",
     iolist_to_binary(json:encode(#{error => Reason}))}.

route(Path, #{module_root := Root, document_root := DocRoot} = State) ->
    case lists:prefix(Root, Path) of
        true ->
            Response = case decode(lists:nthtail(length(Root), Path)) of
                {ok, Name} -> serve(Name, State);
                error -> not_found()
            end,
            case Response of
                %% Other files under the module root, such as precompiled
                %% modules or page assets, may come from the document root.
                {404, _, _} when DocRoot =/= undefined -> static;
                _ -> {response, Response}
            end;
        false when Path =:= "/" ->
            case DocRoot =/= undefined andalso
                 filelib:is_regular(filename:join(DocRoot, "index.html")) of
                true -> static;
                false -> {response, welcome(Root)}
            end;
        false when DocRoot =:= undefined ->
            {response, not_found()};
        false -> static
    end.

%% Shown at "/" when the document root has no index.html of its own, so
%% opening the printed server URL does not end in an error page.
welcome(Root) ->
    Href = unicode:characters_to_binary(Root),
    {200, "text/html; charset=utf-8",
     <<"<!doctype html><title>beam2js serve</title>"
       "<h1>beam2js serve</h1><p>Compiled modules are served under "
       "<a href=\"", Href/binary, "\">", Href/binary, "</a>. "
       "Open the HTML page of your application, for example "
       "<code>", Href/binary, "index.html</code>.</p>\n">>}.

reply(Req, Method, {Code, Type, Body}, State) ->
    Headers = #{<<"content-type">> => Type,
                <<"content-length">> => integer_to_binary(byte_size(Body)),
                <<"cache-control">> => <<"no-cache">>},
    RespBody = case Method of "HEAD" -> <<>>; _ -> Body end,
    {ok, cowboy_req:reply(Code, Headers, RespBody, Req), State}.

serve_static(Req, Method, Path, #{document_root := Root} = State)
        when Method =:= "GET"; Method =:= "HEAD" ->
    case static_file(Path, Root) of
        {ok, File} -> static_response(Req, Method, File, State);
        error -> reply(Req, Method, not_found(), State)
    end;
serve_static(Req, Method, _Path, #{document_root := undefined} = State) ->
    reply(Req, Method, not_found(), State);
serve_static(Req, Method, _Path, State) ->
    reply(Req, Method, {405, "text/plain; charset=utf-8", <<"Method not allowed\n">>}, State).

static_response(Req, Method, File, State) ->
    case file:read_file_info(File) of
        {ok, #file_info{type = directory}} ->
            Index = filename:join(File, "index.html"),
            case filelib:is_regular(Index) of
                true -> static_response(Req, Method, Index, State);
                false -> reply(Req, Method, not_found(), State)
            end;
        {ok, #file_info{type = regular, size = Size}} ->
            ContentType = static_content_type(File),
            Headers = #{<<"content-type">> => ContentType,
                        <<"content-length">> => integer_to_binary(Size)},
            Body = case Method of
                "HEAD" -> <<>>;
                _ -> {sendfile, 0, Size, File}
            end,
            {ok, cowboy_req:reply(200, Headers, Body, Req), State};
        {ok, _} -> reply(Req, Method, not_found(), State);
        {error, Reason} ->
            Code = case Reason of eacces -> 403; _ -> 404 end,
            reply(Req, Method,
                  {Code, "text/plain; charset=utf-8", <<"Not found\n">>}, State)
    end.

static_content_type(Path) ->
    {Type, SubType, Params} = static_mimetype(unicode:characters_to_binary(Path)),
    iolist_to_binary([Type, "/", SubType,
                      [[<<"; ">>, Key, "=", Value] || {Key, Value} <- Params]]).

static_mimetype(Path) ->
    case filename:extension(Path) of
        <<".html">> -> {<<"text">>, <<"html">>, [{<<"charset">>, <<"utf-8">>}]};
        <<".mjs">> -> {<<"text">>, <<"javascript">>, [{<<"charset">>, <<"utf-8">>}]};
        <<".js">> -> {<<"text">>, <<"javascript">>, [{<<"charset">>, <<"utf-8">>}]};
        <<".css">> -> {<<"text">>, <<"css">>, []};
        <<".json">> -> {<<"application">>, <<"json">>, []};
        <<".svg">> -> {<<"image">>, <<"svg+xml">>, []};
        <<".png">> -> {<<"image">>, <<"png">>, []};
        <<".wasm">> -> {<<"application">>, <<"wasm">>, []};
        <<".txt">> -> {<<"text">>, <<"plain">>, [{<<"charset">>, <<"utf-8">>}]};
        _ -> cow_mimetypes:all(Path)
    end.

decode(Encoded) ->
    try uri_string:percent_decode(Encoded) of
        Name when is_list(Name) -> valid_name(unicode:characters_to_list(list_to_binary(Name)));
        _ -> error
    catch _:_ -> error
    end.

%% Names map onto a single file name: no separators, no leading dot, no NUL.
valid_name(Name) when is_list(Name), Name =/= [], length(Name) =< ?MAX_NAME + 8 ->
    case hd(Name) =/= $. andalso
         not lists:any(fun(C) -> C =:= $/ orelse C =:= $\\ orelse C =:= 0 end, Name) of
        true -> {ok, Name};
        false -> error
    end;
valid_name(_) -> error.

serve(Name, State) ->
    case lists:suffix(".nif.mjs", Name) of
        true -> serve_nif(lists:sublist(Name, length(Name) - 8), State);
        false ->
            case lists:suffix(".mjs", Name) of
                true -> serve_module(lists:sublist(Name, length(Name) - 4), State);
                false ->
                    case lists:suffix(".beam", Name) of
                        true -> serve_beam(lists:sublist(Name, length(Name) - 5), State);
                        false -> not_found()
                    end
            end
    end.

serve_nif([], _State) -> not_found();
serve_nif(Name, #{nif_dirs := NifDirs} = State) ->
    case find(Name ++ ".nif.mjs", NifDirs, State) of
        {ok, File} ->
            case file:read_file(File) of
                {ok, Source} -> {200, ?JS, Source};
                {error, _} -> not_found()
            end;
        error -> not_found()
    end.

serve_module(Module, #{cache := Cache} = State) when length(Module) =< ?MAX_NAME ->
    case find(Module ++ ".beam", [], State) of
        {ok, File} ->
            case compile(File, Module, Cache) of
                {ok, Source} -> {200, ?JS, Source};
                {error, Reason} ->
                    logger:warning("beam2js: cannot compile ~ts: ~ts", [File, Reason]),
                    {500, "text/plain; charset=utf-8",
                     unicode:characters_to_binary(["beam2js: ", Module, ": ", Reason, "\n"])}
            end;
        error -> not_found()
    end;
serve_module(_, _) -> not_found().

%% The object file itself, for tools that inspect object code (beam_lib,
%% beam_disasm). Modules are never loaded from it; the browser loads .mjs.
serve_beam(Module, State) when Module =/= [], length(Module) =< ?MAX_NAME ->
    case find(Module ++ ".beam", [], State) of
        {ok, File} ->
            case file:read_file(File) of
                {ok, Beam} -> {200, "application/octet-stream", Beam};
                {error, _} -> not_found()
            end;
        error -> not_found()
    end;
serve_beam(_, _) -> not_found().

not_found() -> {404, "text/plain; charset=utf-8", <<"Not found\n">>}.

find(File, ExtraDirs, #{beam_dirs := BeamDirs}) ->
    case find_in(File, ExtraDirs) of
        {ok, _} = Found -> Found;
        error when BeamDirs =:= code_path ->
            case code:where_is_file(File) of
                non_existing -> error;
                Path -> {ok, Path}
            end;
        error -> find_in(File, BeamDirs)
    end.

find_in(_File, []) -> error;
find_in(File, [Dir | Dirs]) ->
    Path = filename:join(Dir, File),
    case filelib:is_regular(Path) of
        true -> {ok, Path};
        false -> find_in(File, Dirs)
    end.

%% Compiled output is cached per BEAM file and reused while its size and
%% modification time are unchanged.
compile(File, Module, Cache) ->
    case compile(File, Cache) of
        {ok, _} = Result -> Result;
        %% Modules of this escript (such as beam2js itself) live in its archive.
        {error, _} = Error ->
            case compile_escript_module(Module, Cache) of
                {ok, _} = Result -> Result;
                error -> Error
            end
    end.

compile_escript_module(Module, Cache) ->
    case escript_beam(Module ++ ".beam") of
        {ok, Binary} ->
            Key = erlang:md5(Binary),
            case ets:lookup(Cache, {escript, Module}) of
                [{_, Key, Result}] -> Result;
                _ ->
                    Result = beam2js:compile_binary(Binary),
                    ets:insert(Cache, {{escript, Module}, Key, Result}),
                    Result
            end;
        error -> error
    end.

escript_beam(File) ->
    try
        {ok, Sections} = escript:extract(escript:script_name(), []),
        {archive, Archive} = lists:keyfind(archive, 1, Sections),
        {ok, [{_, Binary}]} = zip:extract(Archive, [memory, {file_filter,
            fun(Entry) -> filename:basename(element(2, Entry)) =:= File end}]),
        {ok, Binary}
    catch
        _:_ -> error
    end.

compile(File, Cache) ->
    case file:read_file_info(File, [{time, posix}]) of
        {ok, #file_info{size = Size, mtime = Mtime}} ->
            Key = {Size, Mtime},
            case ets:lookup(Cache, File) of
                [{File, Key, Result}] -> Result;
                _ ->
                    Result = case beam2js_input:read_file(File) of
                        {ok, Binary} -> beam2js:compile_binary(Binary);
                        {error, input_too_large} -> {error, "input exceeds 32 MiB"};
                        {error, Reason} -> {error, file:format_error(Reason)}
                    end,
                    ets:insert(Cache, {File, Key, Result}),
                    Result
            end;
        {error, Reason} -> {error, file:format_error(Reason)}
    end.
