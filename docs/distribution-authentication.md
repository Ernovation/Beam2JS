# Building an authenticated Beam2JS application

This guide is for Erlang developers new to Beam2JS. Beam2JS compiles Erlang
BEAM files to JavaScript modules and runs them in a JavaScript runtime. Here,
the **client** is a browser tab running that runtime and your compiled Erlang
application. The **server** is an Erlang node running `beam2js_server` and your
WebSocket plugin. Your application logic and authentication can stay in Erlang;
the browser's JavaScript is a small bootstrap that connects the transport and
starts the Erlang process.

Beam2JS provides the transport and an admission boundary, not an authentication
scheme. Your Erlang client defines the application messages; your trusted
server plugin decides whether to reply, admit the client, or reject it.
The browser-side Erlang code must use BEAM instructions and OTP modules
supported by Beam2JS. The server-side plugin runs on the normal Erlang/OTP
server and is not compiled to JavaScript. This is Beam2JS's browser
distribution protocol, not the standard Erlang node-to-node distribution
protocol.

If you installed Beam2JS as a Rebar3 or Mix dependency, use the
[dependency guide's authenticated application section](./dependency.md#authenticated-browser-applications)
for runtime asset paths and server startup. The repository build commands
below are for people working from a Beam2JS source checkout.

## Run the complete example first

You need Erlang/OTP 29, Rebar3, and Node.js. From the Beam2JS repository root,
run:

```sh
BEAM2JS_DIST_USERNAME=demo-user \
BEAM2JS_DIST_PASSWORD=change-me \
rebar3 demo distribution
```

Rebar3 builds the compiler, bundled runtime modules, and demo, then starts the
server. Open the URL printed in the terminal. Enter the same username and
password in the page; open the page in a second tab to try messaging between
clients. Stop the server with Ctrl-C.

This example shows all the pieces working together:

| Piece | Example file | What it does |
| --- | --- | --- |
| Browser page and bootstrap | [`index.html`](../examples/distribution/index.html), [`main.mjs`](../examples/distribution/main.mjs) | Loads the runtime, connects to `/dist`, and starts the client Erlang process |
| Client Erlang application | [`distribution_demo.erl`](../examples/distribution/distribution_demo.erl) | Reads the form, sends the login request, handles the reply, then uses distribution |
| Server Erlang plugin | [`distribution_demo_auth.erl`](../examples/distribution/distribution_demo_auth.erl) | Checks the credentials and decides whether to keep the client pending or admit it |

Use those files as a working reference while following the steps below. The
demo's shared environment password is for local use only, not production
account storage.

## Put your own client and server together

For a browser application, create three pieces:

1. **Client Erlang module.** Export a function such as `start/0`. It reads
   credentials or other input (for example, through the DOM API), calls
   `beam2js_dist:send/1`, and waits for a matching reply in its Erlang mailbox.
2. **Server plugin module.** Implement the `beam2js_dist_ws_plugin` behavior.
   In `handle_message/2`, validate the application term and credentials using
   your own account store or identity provider. Return `{send, ...}` for a
   reply that must not admit the client, and `{accept, ...}` only after all
   required checks pass.
3. **Browser page and JavaScript bootstrap.** Serve a page that imports the
   Beam2JS runtime, connects it to `/dist`, and starts your client Erlang
   module. Keep credentials and authentication decisions in the Erlang
   application/plugin, not in this bootstrap.

One possible layout is:

```text
my_app/
  client/my_client.erl
  server/my_auth_plugin.erl
  site/index.html
  site/main.mjs
```

From the Beam2JS repository root, build Beam2JS, compile the two Erlang modules
to separate directories, and make the runtime files available to the page:

```sh
rebar3 build
mkdir -p my_app/build/client my_app/build/server my_app/site/runtime
erlc -pa _build/default/lib/beam2js/ebin -o my_app/build/client my_app/client/my_client.erl
erlc -pa _build/default/lib/beam2js/ebin -o my_app/build/server my_app/server/my_auth_plugin.erl
cp -R runtime/. my_app/site/runtime/
```

Keep the server plugin in `build/server`; do not include it in the directory
served to browsers. Start the server from the repository root:

```sh
_build/default/bin/beam2js serve \
  --port 8080 \
  --root my_app/site \
  --beam-dir my_app/build/client \
  --pa my_app/build/server \
  --nif-dir runtime/otp/lib \
  --websocket-plugin my_auth_plugin
```

`--pa` makes the plugin loadable by the Erlang server. `--beam-dir` tells
Beam2JS which client BEAM files it may compile and serve. The `site/runtime`
directory serves `beam2js.mjs`; `--nif-dir` makes the bundled native runtime
modules available to the browser. The server prints its local URL; open
`http://127.0.0.1:8080/` to load `site/index.html`.

The page's `main.mjs` can use this bootstrap (replace `my_client` and
`start` with your module and function):

```js
import {Runtime} from './runtime/beam2js.mjs';

const runtime = new Runtime({
  moduleBaseURL: new URL('/modules/', document.baseURI),
});
const distributionURL = new URL('/dist', document.baseURI);
distributionURL.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';

await runtime.connectDistribution(distributionURL);
const app = runtime.spawnProcess('my_client', 'start', []);
void app.result.catch(error => console.error('Client application failed:', error));
```

Make `site/index.html` load `main.mjs` as a JavaScript module:

```html
<!doctype html>
<meta charset="utf-8">
<title>My Beam2JS application</title>
<script type="module" src="./main.mjs"></script>
```

Connect before calling `spawnProcess`: Beam2JS assigns a node identity when
connecting, and processes and references created earlier cannot be moved to
that identity.
For a deployed site, use a dedicated document root containing only the public
page and runtime files; do not expose your repository or server-side code.

If you are embedding the server in an Erlang application instead of running
`beam2js serve`, configure `websocket_plugin` and optionally
`websocket_plugin_options` in `beam2js_server:start/1`; the
[README server section](../README.md#web-server) shows that form.

## Message and admission flow

1. The browser bootstrap calls `runtime.connectDistribution(distributionURL)`
   before creating Erlang processes or references. The server sends a random
   opaque node identity. This is a routing identity, not proof of who the user is.
2. A client Erlang process calls `beam2js_dist:send/1` with an application
   message. The runtime attaches that process's PID address and sends the ETF
   term over the WebSocket.
3. Before broker admission, the server plugin receives
   `{application_request, ClientPidAddress, Term}`. It can return
   `{send, ClientPidAddress, ReplyTerm, State}` to send a message back while
   keeping the connection pending, or `{accept, ClientPidAddress, ReplyTerm,
   State}` to send a reply and admit the node to the broker.
4. The runtime delivers plugin messages to the addressed Erlang process's
   mailbox. The client application matches them and correlates them using fields
   in its own terms. On acceptance, the server sends a generic transport
   welcome and the application message; ordinary distribution traffic can then
   begin.

Before admission, normal distribution commands are rejected before reaching
the broker. After admission, the plugin receives each client WebSocket frame
and can pass, block, reply to, or close on it.

## Client Erlang application

The client owns request identifiers, message shape, correlation, and timeout
behavior. The demo keeps a per-process integer request ID and waits for the
matching reply:

```erlang
authenticate(RequestId, Username, Password) ->
    ok = beam2js_dist:send({authenticate, RequestId, Username, Password}),
    receive
        {auth_reply, RequestId, {ok, User}} ->
            {ok, User};
        {auth_reply, RequestId, {error, Reason}} ->
            {error, Reason}
    after 30000 ->
        {error, timeout}
    end.
```

`RequestId` is an application-level correlation value chosen by your code; it
is not a Beam2JS session identifier. The application can send multiple
messages and manage concurrent requests by choosing its own correlation values
and receive patterns. The runtime does not wait for a reply or interpret the
request. `beam2js_dist:send/1` is available only before admission; after that,
use normal Erlang messaging.

The browser bootstrap stays generic:

```js
const runtime = new Runtime({moduleBaseURL: new URL('/modules/', document.baseURI)});
const distributionURL = new URL('/dist', document.baseURI);
distributionURL.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
await runtime.connectDistribution(distributionURL);
const app = runtime.spawnProcess('my_client_app', 'start', []);
void app.result.catch(error => console.error('Client application failed:', error));
```

Do not pass credentials to `connectDistribution`, put them in the URL, or
implement application credential handling in the bootstrap.

## Server Erlang plugin

Configure a module implementing
[`beam2js_dist_ws_plugin`](../src/beam2js_dist_ws_plugin.erl) with
`--websocket-plugin MODULE` (or `websocket_plugin` in the server options).
Compile the plugin with `beam2js_dist_ws_plugin` on the Erlang compiler's code
path, then put the plugin's BEAM directory on the server's code path with
`--pa`. `init/2` runs once for each WebSocket connection and creates that
connection's state. Before admission, the plugin receives the client PID
address alongside the decoded request term. The PID address is only a reply
destination; do not treat it as the authenticated user's identity.

```erlang
handle_message({application_request, ClientPid, Request}, State) ->
    case verify_application_request(Request, State) of
        {accept, Reply, NewState} ->
            {accept, ClientPid, Reply, NewState};
        {reject, Reply, NewState} ->
            {send, ClientPid, Reply, NewState}
    end;
handle_message(Frame, #{authenticated := true} = State) ->
    authorize_distribution_frame(Frame, State);
handle_message(_Frame, State) ->
    {close, 1008, <<"authentication required">>, State}.
```

`{send, ClientPid, ReplyTerm, NewState}` sends a term to the requesting Erlang
process but leaves the connection pending. Use it for a failed login or another
step that must happen before admission. `{accept, ClientPid, ReplyTerm,
NewState}` sends the reply and admits the connection; the runtime can then
register its processes and use ordinary distribution. `{pass, NewState}` lets
an already-admitted frame continue to the distribution broker. A plugin may
also return `{block, NewState}`, `{reply, Frame, NewState}`, or
`{close, Code, Reason, NewState}` for post-admission frames.

The running example is
[`distribution_demo_auth.erl`](../examples/distribution/distribution_demo_auth.erl).
Its client sends `{authenticate, RequestId, Username, Password}`; the plugin
checks the credentials and sends `{auth_reply, RequestId, Result}`. The client
Erlang process performs the correlation. The plugin uses a SHA-256 hash and a
constant-time comparison for the demo password, then removes expected
credentials from connection state after acceptance. Its shared-password model
is not production account storage.

## Erlang terms and transport limits

Application terms are encoded as ETF inside a versioned JSON WebSocket frame.
The server decodes client terms with `binary_to_term(Bytes, [safe])`, which
rejects atoms not already present in the server's atom table. Client replies
are also decoded with safe atom checks. Load modules that define application
atoms on both sides before exchanging terms. In particular, if the plugin does
not mention all atoms used by the client protocol, load the module that defines
those atoms on the server before the first request (for example, with
`code:ensure_loaded/1`). The browser runtime loads the client module when
`spawnProcess/3` starts it.

Client and server application terms are capped at 64 KiB. Compressed ETF is
rejected to prevent small wire payloads from expanding into large allocations.
WebSocket frames have a separate 1 MiB cap. Application messages cannot
contain PIDs, references, ports, or functions; the transport carries the
requesting PID as separately validated routing metadata. Use an application
correlation value such as an integer or binary. Plugins should rate-limit
credential failures and apply application-specific attempt limits.

The server also enforces per-connection frame and byte quotas before calling
the plugin, including before authentication (defaults: 120 frames and 4 MiB
per 60-second window), a 30-second admission timeout, concurrent connection
and registered-PID caps (defaults: 1,000 each), a bounded WebSocket-process
mailbox for outbound frames, and a configurable cap on server-process mailbox
length before delivering a message. Tune these limits for expected traffic.
They bound common accumulation paths but are not CPU quotas, account-level
rate limits, or protection against distributed attacks; enforce identity and
per-account policy in the plugin or an upstream gateway.

## Security checklist

- Use `wss:` anywhere credentials or user data cross an untrusted network.
  The demo's loopback default is not transport security.
- Treat plugin code as trusted server code. Validate request shape, credential
  lengths, account status, tenant membership, and authorization on the server.
- Rate-limit failures by an appropriate identity and network signal. Avoid
  responses that reveal whether an account exists.
- Do not log request terms, passwords, bearer tokens, or ETF payloads. Clear
  password form fields after use, as the demo does.
- If browser cookies or ambient credentials are used, validate the WebSocket
  `Origin` in the plugin or at the HTTP layer and use an appropriate CSRF
  defense. The message transport itself does not provide origin protection.
- Store production secrets as strong password hashes or use an established
  identity provider; do not copy the demo's shared environment password model.
- The challenge's 128-bit node ID is an opaque routing identity, not a secret,
  credential, or proof of client identity.
- Treat `ClientPidAddress` as an untrusted routing destination. A client
  controls its WebSocket frames and can claim any PID serial on its own node;
  do not use that address as a user or process identity in authorization rules.
- Return `{accept, ...}` only after every required authentication and admission
  check succeeds. Broker registration is the boundary after which the runtime
  can send normal distribution commands.

## Testing

Run the distribution unit, broker, plugin, and browser/server integration
coverage with:

```sh
npm run test:distribution
npm run test:server
```

The runtime tests cover generic term sends, mailbox delivery, admission, and
payload limits. Plugin tests cover rejected and accepted application messages.
The browser/server test runs the Erlang client process and Erlang server plugin
over real WebSockets, and checks that distribution commands are blocked before
admission.
