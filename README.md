# Beam2JS

Beam2JS compiles supported Erlang BEAM modules to JavaScript ES modules and
runs them with a small JavaScript runtime. It is an experimental subset, not a
general-purpose Erlang implementation.

## Get started

The compiler currently requires Erlang/OTP 29. Build it from the repository
root, then compile an Erlang module and run it with the JavaScript runtime:

```sh
rebar3 escriptize
mkdir -p build
erlc -o build my_module.erl
_build/default/bin/beam2js build/my_module.beam build/my_module.mjs
```

In a JavaScript entry point, point the runtime at the directory containing the
generated modules and invoke an exported Erlang function:

```js
import {Runtime} from './runtime/beam2js.mjs';

const runtime = new Runtime({moduleBaseURL: new URL('./build/', import.meta.url)});
const result = await runtime.invokeAsync('my_module', 'run', [42n]);
```

## Use Beam2JS as a dependency

Beam2JS can be added to an Erlang/OTP application with Rebar3 or to an Elixir
application with Mix. The dependency exposes the compiler API and the
`beam2js_server` HTTP server; its JavaScript runtime is available under the
application's `runtime/` directory. See the
[dependency guide](docs/dependency.md) for install snippets, examples and
deployment notes, including an
[authenticated browser application](docs/dependency.md#authenticated-browser-applications)
using your own server plugin.

The development container is based on the official
`elixir:1.20.5-otp-29-slim` image. It provides the Elixir compiler and its
precompiled runtime BEAM files; `ERL_LIBS` exposes those files to
`beam2js serve` for on-demand compilation. This supplies the Elixir toolchain
and runtime modules, but does not by itself make every Elixir-generated BEAM
feature supported by Beam2JS.

Modules are downloaded and registered on first use. Erlang integers are
JavaScript `bigint`s; use `runtime.atom('name')` for atoms and
`runtime.float(number)` for floats. See [Runtime API](#runtime-api) for
constructing other terms and scheduling processes.

Generated functions dispatch once per straight-line instruction block, rather
than once per BEAM instruction. Jump targets, exception handlers and call/receive
continuations remain block entry points. Scheduler slices charge approximately
one reduction per function call, with additional safe points for backward
branches and mailbox scans. Recompile existing modules to use this accounting;
`rebar3 otplib` rebuilds the bundled OTP modules.

## Examples

Each example runs with one command that first builds the compiler and the
examples (see [Development commands](#development-commands)).

### Crypto module

The [crypto example](examples/crypto/crypto_demo.erl) runs the bundled Erlang
`crypto` module through its JavaScript NIF:

```sh
rebar3 demo crypto
```

It prints SHA-256 and SHA-512 digests, HMAC-SHA-256, an AES-128-CBC
encrypt/decrypt round trip and the size of generated random bytes. The bundled
API supports `hash/2`, `hash/3`, incremental hash contexts, `mac/4` for HMAC,
`strong_rand_bytes/1`, and `crypto_one_time/5` for AES-CBC, AES-CTR and
AES-GCM. It uses the Web Crypto API, so it works in browsers served from a
secure context and in modern Node.js. Data, keys and IVs must be byte-aligned
binaries.

### Sudoku solver

The [Sudoku example](examples/sudoku/sudoku.erl) is a pure Erlang backtracking
solver with an editable browser interface:

```sh
rebar3 demo sudoku
```

This compiles `sudoku.erl` and serves the page at the printed
`/examples/sudoku/` URL. Edit the 9×9 grid and choose **Solve puzzle** to call
`sudoku:solve/1` in the browser. The page also shows the Erlang source.

`sudoku:solve/1` takes nine rows of nine integers, using `0` for an empty cell.
It returns `{ok, Grid}` for the first solution, `invalid` for malformed input
or conflicting clues, and `unsolvable` for a valid puzzle with no solution.
It does not check whether the solution is unique.

### Browser demo

Build the example's BEAM files and serve them with the Beam2JS web server:

```sh
rebar3 demo browser        # add --port 8000 if port 8080 is taken
```

This runs the Beam2JS web server with the browser example on the Erlang code path.
Open <http://localhost:8080/examples/browser/> (the page, not the server root
`http://localhost:8080/`, which has no application) and stop the server with
Ctrl-C. The Erlang process listens for click, submit and mouse-move events, updates the
page, and exits when you select **Stop process**. The runtime requests
`browser_demo.mjs` from the example and falls back to the bundled generic
`dom` module compiled from [dom.erl](runtime/otp/src/dom.erl). Its JavaScript
implementation in [dom.nif.mjs](runtime/otp/src/dom.nif.mjs) is loaded by the module's
`-on_load` initializer. The example uses browser APIs through this
capability-based module; it is not a general JavaScript interop layer.

### Gomoku

Play a browser based game of Gomoku against the computer:

```sh
rebar3 demo gomoku        # add --port 8000 if port 8080 is taken
```

Open the printed `/examples/gomoku/` URL. The Erlang process owns the board,
checks for five in a row, and chooses the computer's moves. Choose Easy, Club
or Expert; the stronger levels block immediate wins and score open-ended line
patterns, with Expert also weighing the strongest reply. The page includes the
Erlang source behind the game.

### All examples

Build the examples and serve them from one landing page:

```sh
rebar3 demo all         # add --port 8000 if port 8080 is taken
```

Open the printed `/examples/` URL to choose the browser demo, Gomoku, Sudoku,
distribution demo, server demo or interactive shell. The relevant browser
examples include a **View the Erlang source** panel; the interactive shell does
not.

### Browser-to-browser distribution demo

Build and run the two-tab messaging example. Its sample authentication plugin
uses the `BEAM2JS_DIST_USERNAME` and `BEAM2JS_DIST_PASSWORD` environment
variables; each browser tab prompts for those credentials:

```sh
BEAM2JS_DIST_USERNAME=demo-user BEAM2JS_DIST_PASSWORD=change-me rebar3 demo distribution
```

Open the printed `/examples/distribution/` URL in multiple browser tabs. Each
tab runs its Erlang authentication flow through the server plugin, starts the
Erlang application process in `distribution_demo:start/0`, and shows
an encoded token for that process (a PID token, not a node name). Paste any
tab's token into another tab to connect it as a peer; each peer is linked and monitored. The chat messages
are Erlang terms routed by the Beam2JS distribution broker. Closing a tab
reports `noconnection` for its link and monitor watchers in the remaining
tabs. Stop the server with Ctrl-C.

### Server demo

The [server demo](examples/server/server_demo.erl) calls OTP's own `ordsets`
module from the browser without compiling it in advance:

```sh
rebar3 demo server
```

This runs `beam2js serve --pa _build/server`. Open
<http://localhost:8080/examples/server/>. The page imports the runtime
with `moduleBaseURL` set to `/modules/`; the server compiles `server_demo.mjs`
from `_build/server` and `ordsets.mjs` from the OTP installation on first use.

### Interactive Erlang shell

```sh
rebar3 demo shell --port 8000
```

Open <http://localhost:8000/examples/shell/>. This runs OTP's actual `shell`,
`user_drv`, `group` and `edlin` modules in the browser, with JavaScript
replacements for `prim_tty`'s terminal NIFs. Enter expressions ending in a
period; arrow keys edit and recall commands, Tab completes names, and Ctrl+G
opens OTP's job-control menu. The **Stop shell** button stops the Erlang
processes and disconnects input.

Try:

```erlang
X = 21, X * 2.
lists:seq(1, 5).
io:get_line("Name: ").
file:consult("fixtures/browser_shell.terms").
file:list_dir("examples").
```

To embed it in another page, give the terminal element a size, an overflow
policy and a monospace font:

```html
<div id="shell" style="height:25rem;overflow:auto;font:16px/1.3 monospace"></div>
<script type="module">
  import {startBrowserShell} from './runtime/browser-shell.mjs';
  const shell = await startBrowserShell(document.getElementById('shell'), {
    moduleBaseURL: new URL('/modules/', document.baseURI),
    fileBaseURL: new URL('/', document.baseURI),
  });
  // Later: await shell.stop();
</script>
```

The returned object contains `runtime`, `terminal` and `stop()`. It owns a
dedicated runtime; stopping it terminates every process in that runtime.
The supplied terminal renders a visible cursor, cursor/erase controls and ANSI
SGR colors, but is not a complete graphical terminal emulator. Command history
lives in the browser session, not on the server's disk.

### Interactive Elixir shell

```sh
rebar3 demo iex --port 8000
```

Open <http://localhost:8000/examples/iex/>. This starts the installed Elixir
runtime and IEx's evaluator in the browser. The Elixir and IEx BEAM files are
found through `ERL_LIBS` and compiled to JavaScript by `beam2js serve` only
when the browser requests them; their generated JavaScript is kept out of the
repository, so rebuilding the container with a newer Elixir version uses that
version automatically.

Try:

```elixir
Enum.map(1..5, &(&1 * 2))
IO.puts("Hello from IEx")
IEx.configure(inspect: [limit: :infinity])
```

The IEx page uses the same browser terminal and process lifecycle as the
Erlang shell, including Unicode input, command history and ANSI colors.

Files are fetched on demand relative to `fileBaseURL`, which defaults to
`moduleBaseURL`. `file:read_file`, sequential and positional reads, file IO
devices (including `file:consult`), file metadata, directory listing and
changing the virtual working directory are supported. The working directory
is a URL, not a path on the browser host. `beam2js serve` supplies directory
and metadata queries; a generic static server can serve file contents but
may not support those queries. Writes, new directories and deletions go to an
in-memory overlay that lives as long as the runtime and is visible to later
reads; server files themselves are never modified, so deleting or renaming
one returns `{error,erofs}`. OS handles, symlinks and archives are not provided
and return explicit unsupported-operation errors (`enotsup`).

Module loading is separate from file IO. `code:ensure_loaded` and ordinary
remote calls import and register compiled `.mjs` files. Compatibility
requests such as `erl_prim_loader:get_file("lists.beam")` fetch
`<moduleBaseURL>/lists.mjs` and return its JavaScript source and `.mjs` URL,
never a BEAM binary. `code:objfile_extension()` consequently returns `".mjs"`.
This does not add an Erlang-to-BEAM compiler inside the browser.

## Web server

`beam2js serve` starts an Erlang web server that compiles BEAM files to
JavaScript when the browser requests them, so modules need no separate build
step. Point the runtime's `moduleBaseURL` at the server's module root:

```js
const runtime = new Runtime({moduleBaseURL: new URL('/modules/', document.baseURI)});
```

Requests under the module root are handled as follows:

| Request | Response |
| --- | --- |
| `<root><module>.mjs` | `<module>.beam`, compiled to JavaScript |
| `<root><module>.beam` | `<module>.beam` itself, unchanged; `code:which/1` points here so tools like `beam_disasm` can read it |
| `<root><name>.nif.mjs` | `<name>.nif.mjs` from a NIF directory or next to the BEAM files, unchanged |
| anything else | the document root's file at that path, or 404 |

By default every module the server's own Erlang node can load is served: the
BEAM file is located on the code path, which includes the OTP installation and
any `--pa` directories. With one or more `--beam-dir` options only those
directories are searched. A module that the compiler does not support returns
HTTP 500 with the compiler's diagnostic, which makes the runtime's load fail.
Compiled output is cached in memory until the BEAM file's size or modification
time changes.

| Option | Default | Meaning |
| --- | --- | --- |
| `--port N` | `8080` | TCP port; `0` picks a free port |
| `--ip ADDRESS` | `127.0.0.1` | Listening address |
| `--module-root PATH` | `/modules/` | URL path under which modules are served |
| `--beam-dir DIR` | code path | Serve only BEAM files from `DIR`; repeatable |
| `--pa DIR` | | Add `DIR` to the code path; repeatable |
| `--nif-dir DIR` | | Also look for `.nif.mjs` files in `DIR`; repeatable |
| `--root DIR` | `.` | Document root for static files such as pages and the runtime |
| `--no-root` | | Serve no static files |
| `--websocket-plugin MODULE` | none | Trusted Erlang plugin required to enable `/dist` |
| `--max-distribution-term-size BYTES` | `1048576` | Maximum decoded server-bound distribution term size (1 MiB maximum) |
| `--max-distribution-term-depth LEVELS` | `64` | Maximum nested ETF term depth (0-256); advertised to connected browsers |
| `--max-distribution-connections COUNT` | `1000` | Maximum concurrent `/dist` connections, including pre-authentication |
| `--max-distribution-processes-per-connection COUNT` | `1000` | Maximum registered PIDs per connection |
| `--max-distribution-messages-per-minute COUNT` | `120` | Maximum inbound WebSocket frames per connection in each 60-second window |
| `--max-distribution-bytes-per-minute BYTES` | `4194304` | Maximum inbound WebSocket bytes per connection in each 60-second window |
| `--max-distribution-server-mailbox COUNT` | `1000` | Maximum queued messages before server-process sends are rejected |

The server can also run inside an existing Erlang node:

```erlang
{ok, Server} = beam2js_server:start(#{port => 8080,
                                      beam_dirs => ["ebin"],   % or code_path
                                      nif_dirs => ["priv/js"],
                                      max_distribution_term_depth => 96,
                                      max_distribution_connections => 1000,
                                      max_distribution_processes_per_connection => 1000,
                                      max_distribution_messages_per_minute => 120,
                                      max_distribution_bytes_per_minute => 4194304,
                                      max_distribution_server_mailbox => 1000,
                                      websocket_plugin => my_auth_plugin,
                                      websocket_plugin_options => #{realm => <<"demo">>},
                                      document_root => "www"}),
Port = beam2js_server:port(Server),
beam2js_server:stop(Server).
```

The map keys match the command-line options (`ip`, `port`, `module_root`,
`beam_dirs`, `nif_dirs`, `document_root`, `max_distribution_term_size`,
`max_distribution_term_depth`, the `max_distribution_*` connection and traffic
limits, `websocket_plugin`, `websocket_plugin_options`);
`start/1` defaults to no document root. The server uses Cowboy 2.21.0 and
listens on the loopback address unless told otherwise. In the default mode the
server exposes the compiled code of every module on the code path, so restrict
it with `--beam-dir` before making it reachable from other machines.

The `/dist` endpoint refuses WebSocket upgrades with HTTP 503 unless a
`websocket_plugin` is configured. A plugin is trusted server-side Erlang code
implementing [`beam2js_dist_ws_plugin`](./src/beam2js_dist_ws_plugin.erl):

```erlang
-behaviour(beam2js_dist_ws_plugin).
-export([init/2, handle_message/2]).

init(Req, Options) ->
    {ok, initial_auth_state(Req, Options)}.

handle_message(Frame, State) ->
    %% Before admission, inspect {application_request, ClientPid, Term} and
    %% return {send, ClientPid, ReplyTerm, State} or
    %% {accept, ClientPid, ReplyTerm, State}.
    %% After admission, return {pass, State} or apply per-frame policy.
    authorize(Frame, State).
```

`init/2` runs once per WebSocket connection. Before admission,
`handle_message/2` receives `{application_request, ClientPid, Term}`. Return
`{send, ClientPid, ReplyTerm, State}` to send a message to the Erlang process
that sent the request while leaving the session pending, or
`{accept, ClientPid, ReplyTerm, State}` to send a message and admit the node to
the distribution broker. The plugin and client application own message shape
and correlation. After admission, the plugin sees each raw WebSocket frame and
can enforce per-frame permissions.

Client Erlang code calls `beam2js_dist:send/1` with an application term and
receives plugin messages in its normal mailbox. This send path is available
before admission; afterward use normal Erlang messaging. The server decodes
terms with `binary_to_term/2` and the `[safe]` option. Configure a module from
the Erlang code path with `--websocket-plugin MODULE`, or pass
`websocket_plugin` and optional `websocket_plugin_options` to
`beam2js_server:start/1`.

The example's environment-backed plugin is
[`distribution_demo_auth.erl`](./examples/distribution/distribution_demo_auth.erl).
Do not use its shared-password model for production. Use `wss:` (TLS) when
credentials cross an untrusted network; the demo's default loopback binding is
not a substitute for transport security.

See [Building an authenticated Beam2JS application](./docs/distribution-authentication.md)
for the client/server design, plugin API, security limits, and a production
deployment checklist.

### Browser-to-browser process distribution

Beam2JS can route messages between browser runtimes through the server's
`/dist` WebSocket endpoint. This is a Beam2JS protocol, not the OTP Erlang
distribution protocol. Configure each runtime and connect it **before creating
any processes or references**:

```js
import {Runtime} from './runtime/beam2js.mjs';

const distributionURL = new URL('/dist', document.baseURI);
distributionURL.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
const runtime = new Runtime({
  moduleBaseURL: new URL('/modules/', document.baseURI),
});
await runtime.connectDistribution(distributionURL);
const application = runtime.spawnProcess('distribution_demo', 'start', []);
application.result.catch(error => console.error('Distribution demo failed:', error));
```

`connectDistribution` opens the transport and receives an opaque node-ID
challenge. The compiled `distribution_demo:start/0` reads the form values,
sends `{authenticate, RequestId, Username, Password}` with
`beam2js_dist:send/1`, and matches `{auth_reply, RequestId, Reply}` in its own
mailbox. Its JavaScript bootstrap only creates the runtime, opens the transport,
starts the compiled module, and reports fatal startup errors; it does not handle
credentials or application messages.
The Erlang-facing `beam2js_dist:pid_to_token/1`, `token_to_pid/1`, and
`await_registration/1` helpers keep PID publication and registration out of
application JavaScript as well.

The server provides a random 128-bit identity in its initial challenge. It is
carried as a binary node ID (hex-encoded in JSON); runtime
PIDs and references carry that opaque identity plus a local serial number.
The broker registers the node only after the plugin accepts the application
message.
Neither the client nor the server turns a browser's identity into an Erlang
atom. The identity remains fixed for the runtime's lifetime. A runtime can
connect once; after a disconnect, create a new `Runtime` and reconnect. If a
process is created before `connectDistribution`, the connection attempt fails
so existing PIDs cannot silently change identity.
`await runtime.waitForDistributionRegistration(pid)` is available to JavaScript
hosts that publish a PID outside normal Erlang message passing; actor code that
sends the PID in a message needs no extra registration call.

The existing Erlang process operations route transparently by PID:

- `Pid ! Message`, `erlang:send/2,3`, and mailbox `receive` work between
  connected browser runtimes. Terms, including nested PIDs and references, are
  transported in order for frames sent on one connection.
- `link/1`, `unlink/1`, and linked `EXIT` behavior are brokered. A process exit
  sends its exit reason to linked processes; a lost runtime connection is
  reported as `noconnection`.
- `monitor(process, Pid)` and `demonitor/1,2` deliver the usual `DOWN` message.
  Monitoring an absent PID on a live runtime reports `noproc`; a disconnected
  runtime reports `noconnection`. `demonitor` cancels server-side monitoring
  and prevents a later queued notification from being delivered.
- Sending to an absent or stale PID is a no-op, as with Erlang PID sends. There
  is no exactly-once guarantee for a WebSocket connection lost during delivery.

The demo asks for a process PID token, not a node reference. PIDs address
processes directly. Browser-to-browser registered-name routing is not
implemented. A browser can send to a process registered in the Erlang server
using a Beam2JS tuple destination `{Name, <<"server">>}`; the node marker is a
binary, and the server looks up `Name` only as an existing atom. The message
must be encodable as standard ETF and cannot contain PIDs or references.
Remote spawn, RPC, `monitor_node/2`, and full `node/0`, `nodes/0`, and
`node(Pid)` distribution semantics are not implemented.
`node/0` retains the runtime's existing `nonode@nohost` compatibility value;
it does not identify a browser. Standard `term_to_binary` remains standard ETF and returns `badarg` for a
remote PID/reference rather than losing its session identity.
The distribution transport uses versioned Beam2JS-specific ETF tags for those
terms; only Beam2JS distribution peers understand them.

Frames are limited to 1 MiB and encoded terms to 760 KiB. Messages addressed
to server-registered processes are decoded with OTP's
`[safe]` option; compressed terms are limited by their declared decompressed
size, and uncompressed terms by their encoded size. The size limit defaults to
1 MiB and is configurable up to 1 MiB with the `max_distribution_term_size`
server option or `--max-distribution-term-size BYTES`. ETF term nesting is
limited to 64 levels by default (configurable up to 256 with
`max_distribution_term_depth` or `--max-distribution-term-depth LEVELS`).
The server advertises this limit during the WebSocket handshake, and the
browser applies it to incoming ETF messages. Use `beam2js_dist:term_depth/1`
on representative application messages to measure their required depth, then
configure the server with some headroom for expected message variation.
Connections, registrations, inbound traffic, destination socket queues, and
server-process mailboxes also have finite default limits. Inbound frame/byte
quotas apply before authentication; clients that exceed them are closed.
New connections that exceed the connection cap are rejected, and sends to a
server process whose mailbox is full are rejected. These limits are
configurable using the options above; they provide basic resource controls,
not a per-process CPU sandbox or a guarantee against distributed denial of
service.
Opaque browser node IDs never consume
atoms. The endpoint has no built-in user store or tenant policy; the configured plugin
must enforce both. `beam2js serve` binds to loopback by default; do not expose
`/dist` to untrusted clients without TLS and an appropriately isolated
authentication plugin.

The server also answers `?beam2js=stat` and `?beam2js=list` on static file
and directory URLs with `application/vnd.beam2js.file+json` metadata for the
browser filesystem. These queries are confined to the configured document
root and are disabled by `--no-root`. Directory listings expose the names
in that root, so choose `--root` accordingly when serving other machines.

Compiling an OTP module does not supply OS services it depends on. Native
shared libraries, the OTP distribution protocol, and server-side filesystem
writes are not available in a browser. Beam2JS's WebSocket distribution is a
separate, Beam2JS-only transport.

## Runtime API

### Loading and calling modules

```js
const runtime = new Runtime({
  moduleBaseURL: new URL('./build/', import.meta.url),
});

const value = await runtime.invokeAsync('my_module', 'run', [42n]);
```

The runtime imports `<moduleBaseURL>/<module>.mjs` and calls its
`register(runtime)` export when an unloaded module is first called. Concurrent
calls share the in-flight load. A module's `-on_load` initializer completes
before calls continue. Load and initialization failures reject the call with
diagnostics; failed loads can be retried.

The default base URL is the browser document URL or the repository root in
Node.js. Set `moduleBaseURL` to the directory containing the generated modules
(as in the example above); a directory URL should end with `/`.

Use `await runtime.loadModule('my_module')` to load and initialize a module
before making synchronous calls with `runtime.invoke`. Synchronous `invoke`
does not download modules or NIFs. Explicit registration is also supported:
import a generated module and call its `register(runtime)` export.

### Runtime options and standard output

Besides `moduleBaseURL`, `schedulers` and `reductionLimit`, the runtime accepts:

| Option | Default | Purpose |
| --- | --- | --- |
| `stdout` | `process.stdout.write` in Node.js, `console.log` per line in browsers | Receives text written by `io:format` and other output to the default IO server |
| `arguments` | `{root: ['/'], progname: ['erl'], home: ['/']}` | Values returned by `init:get_argument/1` |
| `plainArguments` | `[]` | Strings returned by `init:get_plain_arguments/0` |
| `fileBaseURL` | `moduleBaseURL` | Base URL for the HTTP filesystem |
| `fetch` | Host's `fetch` | Fetch-compatible function used for file IO, not ES module imports |
| `terminal` | None | Optional terminal adapter used by `prim_tty`; provided by `startBrowserShell` |

A custom terminal adapter provides `write(text)`, `onData(callback)` and
`size()` returning `{columns, rows}`. `onData` delivers strings or UTF-8 byte
arrays and returns an unsubscribe function. Optional `onClose(callback)` and
`onResize(callback)` notify EOF and terminal geometry changes.

Processes without a group leader use the IO server registered as `user`,
which the runtime starts on first use. It writes output to `stdout` and
answers input requests with `eof`.

### JavaScript NIFs

An Erlang module can provide fallback functions and load replacements from
JavaScript:

```erlang
-module(example).
-on_load(init/0).
-export([add/2]).

init() -> erlang:load_nif("example", undefined).
add(_, _) -> erlang:nif_error(nif_not_loaded).
```

`erlang:load_nif(Name, LoadInfo)` imports `<Name>.nif.mjs` relative to the
runtime's module base URL. The NIF exports a factory returning descriptors for
existing Erlang functions:

```js
export function nif(runtime, loadInfo) {
  return [{
    name: 'add',
    arity: 2,
    run: (_rt, [left, right]) => ({type: 'return', value: left + right}),
  }];
}
```

The factory may be asynchronous. Replacements are validated and installed
together; they preserve the Erlang functions' export visibility, and other
functions in the module remain Erlang implementations. NIF failures return
`{error, {load_failed, MessageBinary}}` without partially replacing functions.
NIF files and generated modules are trusted executable JavaScript, subject to
normal browser MIME, CORS and CSP rules. This is not a native shared-library
NIF ABI or a sandbox.

### Erlang terms

Use the runtime helpers to create terms at the JavaScript boundary:

| Erlang term | JavaScript representation/helper |
| --- | --- |
| Integer | `bigint`, for example `42n` (at most 1,048,512 bits; BEAM allows 4,194,240) |
| Atom | `runtime.atom('ok')` |
| Float | `runtime.float(3.14)` |
| Empty list | `runtime.nil()` |
| Cons cell | `runtime.cons(head, tail)` |
| Tuple | `runtime.tuple([first, second])` |
| Bitstring | `runtime.bitstring(bytes, bitLength)` |
| Opaque host object | `runtime.hostHandle(object)` |

use `runtime.floatValue`, `tupleSize`, `tupleElement`, `listHead`,
`listTail`, `isBitstring`, `bitstringSize` and `bitstringBytes` to inspect
terms. Tuple element indexes are one-based. `bitstring` copies the input bytes;
bits are most-significant-bit first, and unused low bits in the final byte are
cleared. `hostValue(handle)` unwraps a host handle only in the runtime that
created it. Raw JavaScript numbers and objects are not Erlang terms; use the
runtime helpers rather than constructing term wrappers yourself. Do not mutate
compound term payloads from host code.

### Processes and messages

Use `spawnProcess` to start an Erlang process from JavaScript. Its `result`
property is a promise for the Erlang return value:

```js
const process = runtime.spawnProcess('my_module', 'listen', []);
runtime.sendMessage(process, runtime.atom('stop'));
const result = await process.result;
```

Processes have separate registers, stacks and FIFO mailboxes. Erlang
`receive` can suspend a scheduled process while it waits for a matching
message. Local process names, process dictionaries, references, and supported
relative and absolute timers are available.

Local Erlang links and monitors follow the documented OTP subset:
`spawn_link`, `spawn_monitor`,
`link`, `monitor`, `demonitor` (with `flush` and `info`), `exit/2` and
`process_flag(trap_exit, true)` are supported. Abnormal exits propagate to
linked processes, trapping processes receive `{'EXIT', Pid, Reason}` messages,
and monitors receive `{'DOWN', Ref, process, Pid, Reason}`. From JavaScript,
`runtime.terminateProcess(pid, reason)` sends an exit signal and rejects the
process's `result` promise. `reductionLimit` sets the reductions per process
time slice, approximated by function calls and backward branches rather than
individual instructions. All processes share one JavaScript event loop: ready
processes run back to back, and control returns to the event loop about every
10 ms so timers and I/O are serviced. `schedulers` is still accepted but does
not provide parallel execution. Synchronous host operations can still block the
event loop.

## Supported Erlang subset

See the [compatibility matrix](docs/compatibility.md) for the tested toolchain,
host coverage, and current support boundaries.

The compiler targets the BEAM format and compiler tooling from OTP 29; generated
modules must use runtime ABI 26. The supported subset includes common control
flow and calls; integers, floats, atoms, lists, tuples, maps, binaries and
bitstrings; selected matching and extraction instructions; and a defined set
of Erlang BIFs and arithmetic operations. The runtime adds cooperative local
processes, message passing, selective receive, references, timers, a local
process registry, links and monitors, Erlang `try`/`catch` exception
handling with stack traces, and JavaScript NIF replacements.

OTP's own `lists.beam` compiles and runs unchanged. OTP implements
`lists:reverse/2`, `member/2`, `keyfind/3`, `keymember/3` and `keysearch/3` as
BIFs, so the runtime supplies JavaScript versions of those five when the
`lists` module is loaded.

OTP's stdlib and compiler modules can be compiled from their installed BEAM
files and loaded unchanged, including the building blocks of the interactive
shell: `erl_scan`, `erl_parse`, `erl_lint`, `erl_eval`, `erl_pp`, `io_lib`,
`io`, `re`, `ets`, `maps`, `sets`, `gb_trees`, `sofs` and friends. Functions
that OTP implements as BIFs or NIFs (for example in `lists`, `maps`, `ets`,
`unicode`, `binary`, `persistent_term`, `atomics` and `re`) have JavaScript
implementations that the runtime installs when the module loads. The runtime
generates compiled copies of a few core modules into `runtime/otp/lib` and
uses them when the module root has none; create the bundle with `rebar3 otplib`.
`init`, `code` and `net_kernel` are JavaScript modules describing a single,
non-distributed node.

`re` translates PCRE patterns into JavaScript regular expressions, so a few
PCRE-only features (branch reset groups `(?|...)`, conditional subpatterns,
recursion and subroutine calls, `\K` and backtracking verbs such as `(*SKIP)`)
return compile errors.

This is not a drop-in OTP runtime. Unsupported instructions or operand forms
reject compilation. Exception stack traces include supported source-location
and error metadata, but are not a complete OTP diagnostic implementation.
Beam2JS-specific WebSocket distribution supports selected message, link and
monitor operations between runtimes; it is not OTP distribution. Standard ETF
encoding and decoding support a subset, while Beam2JS distribution uses
additional PID/reference encodings. Remote spawn/RPC, worker-based parallel
execution, native NIFs, ports, drivers and many OTP library functions are not
implemented. Some operations are synchronous and can block the host for large
inputs. Compiler inputs are limited to 32 MiB, gzip-wrapped inputs are bounded
to 32 MiB after decompression, and BEAM containers are limited to 1,024 chunks;
compressed literal chunks are also bounded to 32 MiB of decompressed data.
These limits are not a complete hostile-input defense:
the compiler still relies on OTP's BEAM disassembler, which can intern atoms
and decode nested terms. **Do not compile untrusted BEAM files**.

For precise coverage and remaining gaps, see the
[OTP 29.1.3 opcode ledger](docs/opcodes-otp-29.1.3.md), the
[BIF inventory](docs/bifs-otp-29.1.3.md), and the [design notes](docs/design.md).
The [browser event design](docs/browser-events.md) documents the implemented
DOM adapter and subscription model.

## Development and tests

The recommended development environment is VS Code with Docker and the
Dev Containers extension. Reopen this repository in the container; it supplies
the pinned Erlang/OTP, Node.js, Playwright and Chromium toolchain. Check it with:

```sh
rebar3 test toolchain
```

### Development commands

The repository's rebar3 plugin ([tools/rebar3/beam2js_tasks](tools/rebar3/beam2js_tasks))
adds commands for everyday tasks. Each command first runs the commands it
depends on, so it always uses a compiler built from the current sources:

| Command | Does | Runs first |
| --- | --- | --- |
| `rebar3 escriptize` | Builds the compiler, `_build/default/bin/beam2js` | `compile` |
| `rebar3 otplib` | Generates the OTP fallback bundle in `runtime/otp/lib` | `escriptize` |
| `rebar3 examples` | Compiles the examples into `_build/sudoku`, `_build/browser`, `_build/server` and `_build/iex` | `escriptize` |
| `rebar3 build` | Everything above | `otplib`, `examples` |
| `rebar3 demo sudoku` | Runs the Sudoku solver in Node.js | `otplib`, `examples` |
| `rebar3 demo browser` | Serves the browser demo at `/examples/browser/` until Ctrl-C | `otplib`, `examples` |
| `rebar3 demo server` | Serves the server demo at `/examples/server/` until Ctrl-C | `otplib`, `examples` |
| `rebar3 demo shell` | Runs the browser shell at `/examples/shell/` until Ctrl-C | `otplib`, `examples` |
| `rebar3 demo iex` | Runs the IEx shell at `/examples/iex/` until Ctrl-C | `otplib`, `examples` |
| `rebar3 test` | Runs every test suite (`npm test`) | `otplib` |
| `rebar3 test SUITE...` | Runs the named suites, for example `rebar3 test shell lists` | `otplib` |

```text
compile ── escriptize ─┬─ otplib ───┬─ test
                       │            ├─ build
                       │            └─ demo
                       └─ examples ─┬─ build
                                    └─ demo
```

`otplib` records a hash of its inputs (the compiler sources, the runtime's
Erlang and NIF sources in [runtime/otp/src](runtime/otp/src), the build script
and the OTP version) and skips the rebuild when they are unchanged; `--force`
rebuilds anyway. The generated [runtime/otp/lib](runtime/otp/lib) directory is
gitignored; rebuild it with `rebar3 build` or `rebar3 otplib` instead of
committing generated modules. `demo browser`, `demo server`, `demo shell`
and `demo iex` accept
`--port N` (default 8080) and `--ip ADDRESS` (default `127.0.0.1`). `test`
installs the Node.js dependencies with `npm ci` when they are missing. Run
`rebar3 help COMMAND` for details.

The npm scripts in [package.json](package.json) run the suites without
building anything first, so `npm test` and `npm run test:SUITE` work after a
`rebar3 build`. To compile a single module by hand, run
`_build/default/bin/beam2js input.beam output.mjs`.

### Test suites

Each suite can also be run on its own (`rebar3 test SUITE` or
`npm run test:SUITE`): `toolchain`, `input-limits`, `integration`, `execution`, `opcodes`, `bifs`, `maps`, `funs`, `errors`,
`links`, `lists`, `binary`, `otplib`, `shell`, `loader`, `sudoku`, `server`,
`browser`, `browser-shell` and `iex`. The `server` suite starts `beam2js serve` and loads both browser
examples through it in Chromium.
`input-limits` checks bounded file reads, BEAM chunk validation, and bounded
gzip and compressed-literal expansion.
`links` compiles [fixtures/process_links.erl](fixtures/process_links.erl)
and checks that its link, monitor, exit-signal and exception scenarios produce
the same results in Beam2JS as in OTP.
`lists` compiles OTP's installed `lists.beam` and
[fixtures/lists_cases.erl](fixtures/lists_cases.erl) and compares every
exported `lists` function with OTP.
`binary`, `otplib` and `shell` follow the same approach with
[fixtures/binary_cases.erl](fixtures/binary_cases.erl),
[fixtures/otp_lib_cases.erl](fixtures/otp_lib_cases.erl) and
[fixtures/shell_cases.erl](fixtures/shell_cases.erl); `shell` compiles
the OTP modules that the interactive shell builds on and compares scanning,
parsing, linting, evaluation, formatting and `re` results with OTP.
`browser-shell` boots the interactive OTP shell in Chromium and tests
evaluation, exception recovery, line editing and history, Unicode input,
terminal resizing, HTTP files/directories and on-demand `.mjs` loading.
`iex` boots the installed Elixir/IEx runtime in Chromium and tests Elixir
evaluation, ANSI rendering and on-demand compilation of Elixir BEAM modules.

An optional `rebar3 test otp-opcodes` probe compiles and executes original
OTP opcode-oriented testcase bodies. It is not in the default test run:
some applicable functionality and Common Test prerequisites remain missing.
See [Original OTP opcode tests](docs/otp-opcode-tests.md) for commands,
result meanings, verified fixes and outstanding work.
