# Beam2JS architecture

## Scope

Beam2JS compiles supported OTP 29 BEAM modules to JavaScript ES modules. The
generated module registers its Erlang functions with the separately supplied
JavaScript runtime and runs in Node.js or a browser. This is an experimental
compatibility subset, not a general OTP implementation. The user-facing
commands and examples are documented in the [README](../README.md); the
release-specific instruction and BIF details are in the
[opcode ledger](opcodes-otp-29.1.3.md) and [BIF inventory](bifs-otp-29.1.3.md).

## Compiler

The compiler is an Erlang application built with OTP 29. It uses OTP's
`beam_disasm` to read BEAM modules, lowers supported normalized instructions
to generated JavaScript, and rejects unsupported instructions or operand
forms rather than emitting incomplete code. The checked-in opcode ledger is
an independent inventory of OTP 29.1.3's generic instructions; it is not a
raw BEAM decoder or a claim that every ledger entry is implemented.

Generated modules export `register(runtime)` and carry runtime ABI 26. The
output names Erlang modules and functions as data, and compilation writes the
completed output atomically. Stripped BEAM modules are supported for the
tested instruction subset. OTP disassembly can normalize instructions and
depends on execution-relevant metadata, so its availability does not imply
complete instruction, validation, or release coverage.

The compiler does not compile Erlang source in the browser. `beam2js serve`
can compile a BEAM file on demand, while the JavaScript runtime loads generated
`.mjs` modules. The runtime can also supply bundled OTP modules and JavaScript
NIF replacements. See the [loader and NIF contract](../README.md#runtime-api).

## Runtime

The runtime owns term operations, function resolution, process state,
mailboxes, timers, module loading and host adapters. Generated calls use
resumable process frames; local and external calls, tail calls, selected
exception handling and selective receive are supported for the documented
subset. Module loading is per runtime, shares concurrent loads, and completes
an Erlang `-on_load` initializer before scheduled callers continue.

Terms include arbitrary-precision integers within the runtime's documented
limit, finite floats, atoms, proper and improper lists, tuples, maps,
bitstrings, funs, local or distributed PIDs and references, and opaque
host handles. Exact and numeric comparisons, map keys, literals, matching,
binary operations and callable BIFs are implemented in tested slices. The
[term representation notes](terms.md) describe their current host
representations and limitations.

Processes have separate registers, stacks, dictionaries and FIFO mailboxes.
Cooperative scheduling uses function-call and backward-branch safe points;
all schedulers still share one JavaScript event loop. Receive timers, process
registries, links, monitors and exit signals have local support. Calls and
operations that do not yield can block the host event loop.

JavaScript NIF modules are trusted host extensions, not OTP native shared
libraries or a sandbox. The bundled DOM adapter exposes explicit browser
capabilities and sends event snapshots to Erlang process mailboxes; see
[Browser events](browser-events.md).

## Distribution and hosts

An optional Beam2JS-specific WebSocket protocol supports selected message,
link, monitor, PID and reference behavior between connected runtimes and
server-registered processes. It is not the OTP distribution protocol.
Standard ETF support covers a tested subset; Beam2JS distribution uses
additional encodings for runtime identities. Remote spawn, RPC,
browser-to-browser registered-name routing, ports, drivers and native NIFs
are not provided.

Host adapters cover the documented browser DOM, virtual file I/O, terminal,
HTTP and cryptographic scenarios. Their availability and behavior are not a
general JavaScript interoperability guarantee. Worker-based parallel
execution is not implemented, and opaque host handles are not an isolation
boundary.

## Compatibility and safety

Compatibility claims are limited to the exact OTP producer/tooling version,
instruction forms, BIFs, libraries and hosts exercised by tests. Node.js and
Chromium differential suites cover selected normal and stripped modules;
the optional original-OTP testcase probe is not part of the default test
suite. See the [test commands and suite descriptions](../README.md#development-and-tests)
and [probe limitations](otp-opcode-tests.md).

The compiler relies on OTP's BEAM helpers and has not completed a security
audit of all malformed or hostile input paths. Before calling the disassembler,
it bounds input reads and gzip expansion to 32 MiB, limits BEAM containers to
1,024 chunks, and bounds compressed literal expansion to 32 MiB. These checks do
not limit nested-term depth or prevent OTP from interning atoms.
**Do not compile untrusted BEAM files.** The server must also be configured with appropriate module
directories and a trusted authentication plugin before exposing it beyond
loopback; see the server guidance in the README.

## References

- [OTP 29.1.3 generic opcode definitions](https://github.com/erlang/otp/blob/OTP-29.1.3/lib/compiler/src/genop.tab)
- [OTP 29.1.3 disassembler source](https://github.com/erlang/otp/blob/OTP-29.1.3/lib/compiler/src/beam_disasm.erl)
- [OTP `beam_lib` documentation](https://www.erlang.org/doc/apps/stdlib/beam_lib.html)
