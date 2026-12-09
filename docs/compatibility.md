# Compatibility matrix

Beam2JS is an experimental compatibility subset, not a general-purpose Erlang
or OTP implementation. This matrix summarizes the tested baseline and the
boundaries of current support. **Tested** means the repository exercises the
listed path; it does not mean every input, operand form, or application is
compatible.

## Toolchain and hosts

| Area | Tested baseline or support | Boundary |
| --- | --- | --- |
| Compiler host | Erlang/OTP 29; default CI pins OTP 29.1.3, compiler 10.0.8, and ERTS 17.1.2. | The compiler requires OTP 29. Other OTP patch releases are not part of the CI baseline. |
| BEAM producer | OTP 29.1.3-generated modules, including selected stripped fixtures. | The compiler consumes BEAM files through OTP 29's disassembler; it does not compile Erlang source. Older-produced files may work if readable and limited to supported forms, but producer-version compatibility is not guaranteed. Other producer releases are not comprehensively tested. |
| Generated module ABI | Runtime ABI 26. | Generated `.mjs` modules must match the runtime ABI they use. |
| JavaScript runtime: Node.js | Node.js 20.19.2 in default CI. | Other Node.js versions are not part of the tested baseline. |
| JavaScript runtime: browser | Chromium 140.0.7339.186 in default CI. | Firefox, WebKit, Safari, and other browser versions are not verified by the default suite. |
| Elixir-generated BEAM | The browser IEx scenario is tested in the pinned Elixir 1.20.5 / OTP 29 development environment. | Beam2JS does not compile Elixir source; generated BEAM must use supported instructions and runtime behavior. This is not a general Elixir compatibility guarantee. |

The default [CI workflow](../.github/workflows/ci.yml) runs `rebar3 test` in
the pinned [development container](../.devcontainer/Dockerfile). The
Node.js/Chromium differential tests cover selected fixtures, not the full OTP
test suites. The optional [original OTP opcode probe](otp-opcode-tests.md) is
not part of default CI.

## Language and runtime coverage

| Area | Current status | Details and limits |
| --- | --- | --- |
| BEAM instructions | Partial; supported normalized forms compile and execute, while unsupported instructions or operand forms are rejected. | The [OTP 29.1.3 opcode ledger](opcodes-otp-29.1.3.md) tracks decoding, validation, lowering, runtime semantics, and tests separately. Its partial entries do not imply complete raw-opcode decoding or full operand coverage. |
| Erlang BIFs | Selected BIF instructions and callable BIFs are implemented and tested; many are not implemented. | See the [BIF inventory](bifs-otp-29.1.3.md). OTP classification, export presence, or successful name resolution alone does not establish Beam2JS support. |
| OTP libraries | Selected OTP modules and application scenarios are exercised, including `lists`, shell building blocks, browser examples, and IEx. | A module may compile and still call unsupported instructions, BIFs, or host services. This is not general OTP application compatibility. |
| Erlang terms | Atoms, integers, finite floats, lists, tuples, maps, bitstrings, supported funs, PIDs, references, and host handles have runtime representations. | Integer values are limited to 1,048,512 bits. See [term representation and limits](terms.md); supported term types do not imply every operation on them is implemented. |
| Local processes | Cooperative processes, mailboxes, selective receive, timers, registry, links, and monitors have tested subsets. | Processes share one JavaScript event loop. Reduction accounting is approximate; synchronous operations can block it. Worker-based parallel execution and complete OTP signal/race semantics are not claimed. |
| Host adapters | Selected browser DOM, virtual file I/O, terminal, HTTP, cryptographic, and JavaScript NIF scenarios are supported. | Adapters are capability-specific. JavaScript NIFs are trusted executable code, not a sandbox or the native NIF ABI. |
| Distribution | Selected messaging, link, and monitor operations work over the Beam2JS WebSocket protocol. | This is not Erlang/OTP distribution. Remote spawn, RPC, and other documented gaps remain unsupported; see the [README](../README.md#browser-to-browser-process-distribution). |
| Native and OS facilities | Native NIFs, ports, drivers, and general OS integration are not provided. | Compiling an OTP module does not supply the native or operating-system services it may require. |

## Safety and operational limits

- Compiler file reads and in-memory inputs are capped at 32 MiB. Raw BEAM
  containers may contain at most 1,024 chunks. Gzip-wrapped inputs are bounded
  to 32 MiB after decompression. Compressed literal chunks are checked with
  bounded decompression and may expand to at most 32 MiB.
- **Do not compile untrusted BEAM files.** The compiler relies on OTP's BEAM
  helpers, which can still intern atoms and decode deeply nested terms.
  Malformed or hostile input paths have not completed a security audit. These
  size limits do not make compilation safe for untrusted input. See the
  [design notes](design.md#compatibility-and-safety).
- The runtime does not reproduce OTP's general resource, garbage-collection,
  or scheduling guarantees. Long synchronous operations can block the host.
- Beam2JS distribution frames are limited to 1 MiB; encoded distributed terms
  are limited to 760 KiB. Server-bound decoded terms have a configurable
  1 MiB default limit. These transport limits do not establish general
  compiler-input safety.
- The server binds to loopback by default. Before exposing it, restrict served
  BEAM directories and configure a trusted authorization plugin as described
  in the [server documentation](../README.md#web-server).
