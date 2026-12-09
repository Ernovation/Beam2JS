# Using Beam2JS as a dependency

Beam2JS is an Erlang/OTP application that compiles supported BEAM modules to
JavaScript and includes an HTTP server that can compile modules on demand. Your
application owns its Erlang source, JavaScript entry point, static files and
deployment configuration; no Beam2JS source changes are required.

The repository now includes Rebar3 and Mix package metadata. The Hex snippets
below apply after a release is published; this change does not publish a
package.

The compiler must run on Erlang/OTP 29 (tested against OTP 29.1.3). This is
separate from the OTP release that produced an input BEAM file: the compiler
checks the host VM release, not the BEAM's compiler metadata. An older BEAM
file is not rejected solely because it was produced by an older OTP or Elixir,
but it must be readable by OTP 29's disassembler and use instructions and
features supported by Beam2JS. The JavaScript runtime has ABI 26 and runs in
modern Node.js and browsers. This is an experimental Erlang subset, not a
general-purpose Erlang or OTP runtime. See
[Supported Erlang subset](../README.md#supported-erlang-subset) for its limits.

## Install

### Rebar3

Add the Git dependency to your application's `rebar.config`:

```erlang
{deps, [
    {beam2js, {git, "https://github.com/Ernovation/Beam2JS.git",
               {branch, "main"}}}
]}.
```

For reproducible builds, pin a release tag or commit instead of a moving
branch. After a version is published to Hex, the dependency can instead be
declared by version:

```erlang
{deps, [{beam2js, "0.1.0"}]}.
```

Compile the consuming application normally with `rebar3 compile`. Beam2JS
requires the `compiler` and Cowboy applications; Rebar3 resolves its declared
dependencies.

### Mix

Add the Git dependency to `deps/0` in your `mix.exs`:

```elixir
defp deps do
  [
    {:beam2js, git: "https://github.com/Ernovation/Beam2JS.git", branch: "main"}
  ]
end
```

Pin a tag or commit for reproducible builds. Once Beam2JS has been published
to Hex, use a version dependency instead:

```elixir
{:beam2js, "~> 0.1"}
```

Then run `mix deps.get` and `mix compile`. Mix compiles the Erlang modules in
the dependency's `src/` directory and fetches Cowboy as a transitive
dependency.

## Compile Erlang modules to JavaScript

Compile your own Erlang modules with your normal Rebar3 or Mix workflow. The
compiler API accepts a BEAM file path and an output JavaScript module path:

```erlang
case beam2js:compile_file("_build/default/lib/my_app/ebin/my_client.beam",
                          "priv/www/modules/my_client.mjs") of
    ok ->
        ok;
    {error, Reason} ->
        error({beam2js_compile_failed, Reason})
end.
```

`beam2js:compile_binary/1` is available when the BEAM contents are already in
memory. Both APIs return explicit errors for unsupported input. Compilation
must run on OTP 29.

In JavaScript, import the runtime from the packaged runtime directory and call
an exported Erlang function:

```js
import {Runtime} from '/runtime/beam2js.mjs';

const runtime = new Runtime({
  moduleBaseURL: new URL('/modules/', document.baseURI),
});
const result = await runtime.invokeAsync('my_client', 'run', [42n]);
```

For a Rebar3 application, locate the packaged runtime directory relative to the
installed application:

```erlang
RuntimeDir = filename:join(code:lib_dir(beam2js), "runtime").
```

If you override the dependency with a local Rebar3 checkout, use that checkout's
source `runtime/` directory; Rebar3's compiled checkout directory does not
contain these ancillary assets.

For a Mix application, locate the dependency source directory during the
frontend build:

```elixir
runtime_dir = Path.join(Mix.Project.deps_paths()[:beam2js], "runtime")
```

Copy or serve that directory at the URL used by your frontend. Use
`runtime.atom/1`, `runtime.float/1` and the other runtime constructors when
passing Erlang terms from JavaScript; see the [Runtime API](../README.md#runtime-api).

## Serve modules and runtime assets

`beam2js_server` can run under your existing Erlang node. It serves BEAM files
from the node's code path and compiles requested `.mjs` modules on demand:

```erlang
{ok, Server} = beam2js_server:start(#{
    port => 8080,
    beam_dirs => code_path,
    nif_dirs => ["priv/www/runtime/otp/src"],
    document_root => "priv/www"
}),
Port = beam2js_server:port(Server).
```

Arrange for the frontend assets, including Beam2JS's runtime directory, to be
copied into `priv/www` before starting the server. Serving NIF assets from that
same directory works in both Rebar3 and Mix applications.

Set the frontend runtime's `moduleBaseURL` to `http://localhost:8080/modules/`.
The server's document root serves your frontend assets. The server can be added
to your application's supervision tree with
`beam2js_server:start_link/1`.

By default, the server can compile modules available on the Erlang code path.
Before exposing it beyond localhost, restrict `beam_dirs` to the intended BEAM
directories and review the
[server security and distribution notes](../README.md#web-server). The
distribution WebSocket endpoint stays disabled unless you explicitly configure
a trusted authorization plugin.

### Authenticated browser applications

The authentication example works for applications that use Beam2JS as a
Rebar3 or Mix dependency; you do not need Beam2JS's repository-only
`rebar3 demo` command. Your application compiles its Erlang modules normally,
starts `beam2js_server`, and serves the Beam2JS runtime as part of its web
assets. The server compiles the browser-side client BEAM module to JavaScript
when the browser requests it.

The pieces have different jobs:

| Piece | Runs where | Purpose |
| --- | --- | --- |
| Client Erlang module | In the browser's Beam2JS runtime | Reads client input, sends an application term with `beam2js_dist:send/1`, and receives the plugin's reply in its mailbox |
| Browser JavaScript entry point | In the browser | Connects to `/dist`, then starts the client Erlang module; it should not implement authentication |
| Authentication plugin | In your normal Erlang server | Validates the request and returns `{send, ...}` to keep the connection pending or `{accept, ...}` to admit it |
| `beam2js_server` | In your Erlang server | Serves the web page, runtime assets, and compiled client modules, and hosts `/dist` |

Implement the plugin as an Erlang module in your application, with
`-behaviour(beam2js_dist_ws_plugin)`. The server process must have the plugin
module on its Erlang code path. Keep the plugin's BEAM directory on that code
path, but do not include it in `beam_dirs`: `beam_dirs` controls which BEAM
modules are exposed to browser clients. Point `beam_dirs` only at the client
application modules that the browser should load. If the client and plugin are
compiled into the same `ebin` directory, `beam_dirs` cannot hide only the
plugin; split the client modules into a separate application or BEAM directory
if you need to keep server modules private. A common production layout is a
client application whose BEAM files are served to browsers and a server
application containing the authentication plugin and other private code.

The browser bootstrap can be the same for Rebar3 and Mix applications:

```js
import {Runtime} from '/runtime/beam2js.mjs';

const runtime = new Runtime({
  moduleBaseURL: new URL('/modules/', document.baseURI),
});
const distributionURL = new URL('/dist', document.baseURI);
distributionURL.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';

await runtime.connectDistribution(distributionURL);
const app = runtime.spawnProcess('my_client', 'start', []);
void app.result.catch(error => console.error('Client application failed:', error));
```

The page and `/runtime/` files must be available under the server's
`document_root`. As part of your frontend or release build, copy the complete
Beam2JS `runtime/` directory to `priv/www/runtime/` (or your chosen document
root). For Rebar3, find the dependency runtime directory with
`filename:join(code:lib_dir(beam2js), "runtime")`. For a Mix frontend build,
use `Path.join(Mix.Project.deps_paths()[:beam2js], "runtime")`. The server's
default module URL is `/modules/`; keep it in sync with the browser's
`moduleBaseURL`.

Compile the client module as part of your consuming application. Ensure the
`beam2js` application is started with your application: list it in the Rebar3
application's `.app.src` `applications` list, or call
`Application.ensure_all_started(:beam2js)` from a Mix application before
starting the server. After your application has loaded `my_client`, the server
can be configured like this:

```erlang
{module, my_client} = code:ensure_loaded(my_client),
ClientBeamDir = filename:dirname(code:which(my_client)),
DocumentRoot = filename:join(code:priv_dir(my_server_app), "www"),
RuntimeDir = filename:join(code:lib_dir(beam2js), "runtime"),
{ok, Server} = beam2js_server:start_link(#{
    port => 8080,
    document_root => DocumentRoot,
    beam_dirs => [ClientBeamDir],
    nif_dirs => [filename:join(RuntimeDir, "otp/src")],
    websocket_plugin => my_auth_plugin,
    websocket_plugin_options => #{}
}).
```

Add that `start_link/1` call as a child of your application's supervisor in
production. The plugin is loaded from the server application's normal code
path; `websocket_plugin_options` is passed to the plugin's `init/2` for each
connection. `nif_dirs` points at the dependency's Erlang-side JavaScript NIF
implementations (files ending in `.nif.mjs`; these are JavaScript shims, not
compiled Erlang C NIFs), while `priv/www/runtime/` serves the browser runtime.
These are separate paths with separate purposes. This is a regular Erlang/OTP server
using your plugin; only the client application runs in the browser's
Beam2JS runtime.

In a Rebar3 release, `code:lib_dir(beam2js)` locates the installed dependency.
In Mix, use `Mix.Project.deps_paths/0` during the asset build to copy the
runtime; at server startup, `code:lib_dir(beam2js)` can locate the loaded OTP
application. The standard dependency setup and runtime asset locations are
described above for [Rebar3](#rebar3) and [Mix](#mix).

For the Erlang message format, plugin callback decisions, and authentication
security guidance, follow the
[authenticated application guide](./distribution-authentication.md). It
includes a working repo demo and explains which parts to replace with your own
client protocol and account verification.

## Package contents and compatibility

The Rebar3 and Mix package manifests include `src/`, the JavaScript `runtime/`,
examples and user documentation. Installed Rebar3 dependencies can locate the
runtime through `code:lib_dir(beam2js)`; a local Rebar3 checkout uses its
source directory, and Mix frontend builds can use
`Mix.Project.deps_paths()[:beam2js]`. Copy the runtime into your application's
static assets for deployments that serve it through `beam2js_server`.
Repository-only development tooling and tests are not included.

When building a release package from this repository, run `rebar3 otplib`
before creating the Hex archive to generate the full OTP fallback bundle under
`runtime/otp/lib`; the package manifests include it when present. The on-demand
server can also compile BEAM modules from its Erlang code path and serve NIF
sources from `runtime/otp/src`.

The fallback bundle consists of generated JavaScript modules for selected OTP
modules and Beam2JS runtime modules. It is not a bundled Erlang VM or a
replacement for the Erlang host used by the compiler API or on-demand server.
The checkout contains some pre-generated modules; generating the full bundle
uses the local OTP installation and requires OTP 29. Once modules have been
compiled to JavaScript, however, deploying them with this bundle does not
require Erlang/OTP.

### Erlang and Elixir host requirements

The Erlang package depends on OTP's `kernel`, `stdlib` and `compiler`
applications, as well as Cowboy. Rebar3 or Mix resolves Cowboy and its Cowlib
and Ranch dependencies; they do not need to be installed separately.
Beam2JS does not declare or test a minimum OTP version for using the Erlang
application generally. However, its compiler API explicitly returns an error
unless the host VM is OTP 29. This also applies to on-demand compilation by
`beam2js_server`, so use OTP 29 for those features. Do not assume that merely
being able to install or compile the dependency on an older OTP means its
compiler API is supported there.

The Mix project declares Elixir 1.14 or newer for dependency resolution and
compilation. Rebar3 users do not need Elixir. Mix and Elixir are not runtime
requirements of the Erlang package unless the consuming application itself
uses Elixir.

### JavaScript deployment requirements

The browser client runs in a modern browser; users do not need to install
Node.js. Deploy the generated modules along with Beam2JS's JavaScript runtime
assets as described above. If you also use `beam2js_server` for serving or
on-demand compilation, its Erlang host requirements are described above; it
does not require Node.js to run.

Node.js is needed only if you choose to run the JavaScript runtime under Node
or to use repository build and test tooling, including regenerating the OTP
fallback bundle.

Beam2JS only claims compatibility for the tested BEAM subset described in the
README; installing the dependency does not make arbitrary OTP or Elixir BEAM
files executable. Elixir-generated BEAM files are subject to the same
instruction, BIF and runtime limitations.
