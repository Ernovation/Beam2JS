%% @doc Browser HTTP and HTTPS client for Beam2JS applications.
%%
%% The request and response shapes follow `httpc:request/4` so applications
%% can share request-building code between browser and Erlang/OTP builds.
-module(http).
-on_load(init/0).
-export([request/1, request/3, request/4, cancel_request/1]).

-type method() :: get | head | post | put | patch | delete | options | trace.
-type header() :: {string() | binary(), string() | binary()}.
-type option() :: {timeout, timeout()} | {autoredirect, boolean()}.
-type request_option() :: {sync, boolean()} | {body_format, string | binary}.
-type request() :: string() | binary() |
                   {string() | binary(), [header()]} |
                   {string() | binary(), [header()], string() | binary(), iodata()}.
-type response() ::
    {{string(), non_neg_integer(), string()}, [header()], string() | binary()}.
-type result() :: {ok, response()} | {ok, reference()} | {error, term()}.

-export_type([method/0, header/0, option/0, request_option/0,
              request/0, response/0, result/0]).

%% @doc Sends a GET request to URL.
-spec request(string() | binary()) -> result().
request(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Sends a request with httpc-compatible arguments and no request options.
-spec request(method(), request(), [option()]) -> result().
request(_, _, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Sends an HTTP or HTTPS request using Fetch in a browser or Node.js
%% with its global `fetch` API (Node.js 18 or later).
%% Supported HTTP options are `timeout` and `autoredirect`; supported request
%% options are `sync` and `body_format`. The default is synchronous. With
%% `{sync, false}`, returns `{ok, RequestId}` and sends
%% `{http, {RequestId, Response}}` or `{http, {RequestId, {error, Reason}}}` to
%% the calling process. Async response bodies are binaries. Browser security,
%% CORS, and TLS policy are enforced by the host browser. The Fetch API does
%% not expose the negotiated protocol version, so the response status line
%% reports `HTTP/1.1`. Unsupported options and the `trace` method return an
%% error tuple.
-spec request(method(), request(), [option()], [request_option()]) -> result().
request(_, _, _, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Cancels an outstanding asynchronous request owned by the calling
%% process. Returns `{error, not_found}` if it has already completed or is
%% owned by another process.
-spec cancel_request(reference()) -> ok | {error, not_found}.
cancel_request(_) -> erlang:nif_error(nif_not_loaded).

init() -> erlang:load_nif("http", 0).
