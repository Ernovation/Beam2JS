# Original OTP testcase probe

The optional `otp-opcodes` task runs selected original OTP 29.1.3 testcase
bodies against the Beam2JS runtime. It is an ongoing compatibility
investigation, not a claim that every applicable OTP testcase passes or that
the selected suites represent full Common Test compatibility.

## Source and discovery

The original emulator and compiler suite sources are not vendored in this
repository. The probe requires a separate OTP 29.1.3 source checkout at the
location expected by [`test/otp-opcode-suites.mjs`](../test/otp-opcode-suites.mjs).
The repository includes the cataloger
[`test/otp_suite_catalog.erl`](../test/otp_suite_catalog.erl), which compiles
the suites, discovers cases and groups, and records statically named remote
dependencies. Discovery uses OTP helpers; it does not execute testcase bodies
on native Erlang.

The probe runs testcase bodies in separate Node.js processes against the
Beam2JS server. **It is not a full Common Test run:** suite/group/case setup,
cleanup hooks, repeated-group policies and compiler-option matrices are not
reproduced. The default suite selection is provisional rather than an
exhaustive applicability classification.

## Running

Build the compiler and provide the external OTP source checkout before running
the optional probe:

```sh
rebar3 escriptize

# Build/discover suites without running testcase bodies.
npm run test:otp-opcodes -- --catalog-only

# Run the default opcode-oriented selection.
rebar3 test otp-opcodes

# Run selected testcase bodies.
npm run test:otp-opcodes -- --skip-build \
  --suite=emulator/guard_SUITE --case=guard_bifs --timeout=30000
```

`--suite` accepts `emulator/NAME` or `compiler/NAME`; `--suite` and `--case`
accept comma-separated values. Supported options are:

| Option | Default | Meaning |
| --- | --- | --- |
| `--timeout=MS` | 5000 | Per-case wall-clock budget, including module loading |
| `--concurrency=N` | 2 | Concurrent case processes; accepts 1 through 4 |
| `--report=PATH` | `_build/otp-opcode-tests/results.json` | JSON result file |
| `--skip-build` | Off | Reuse previously generated suite files |
| `--catalog-only` | Off | Build/discover without running testcase bodies |

This probe is not part of `npm test`. It exits nonzero on failures, timeouts,
resource-limit exits or translation blockers. Unknown options and selections
are errors, not successful empty runs.

## Results

Each body runs in a separate Node process with a timeout. The controller starts
the testcase in its own Erlang process. The test-only `ct` and `test_server`
adapters provide logging, failures and duration utilities; failures retain
their reasons. Compiler, application, code-loading and native-driver
operations are not replaced with successful stubs.

| Result | Meaning |
| --- | --- |
| `pass` | The original body returned normally under the supplied configuration |
| `skip` | The body returned an explicit skip result |
| `fail` | An exception, explicit failure or unexpected process exit occurred |
| `timeout` | The configured execution budget expired |
| `resource_limit` | The isolated Node process exhausted its V8 heap |
| `blocked` | The suite could not be translated or discovered |

Catalog and result JSON files are written under `_build/otp-opcode-tests` by
default. A timeout does not prove incorrect instruction semantics. Likewise,
failure to create a port, invoke a native compiler or initialize a missing
Common Test prerequisite is not automatically an opcode failure. For mixed
tests, applicable language checks still need separate validation.

## Verified compatibility fixes

Original test bodies have exposed and helped verify these corrections:

| Correction | Testcase examples |
| --- | --- |
| Function-clause stack frames contain failing arguments | Emulator `guard_bifs`; compiler `function_clause` |
| BIF error frames retain arguments and tail callers | Emulator `pending_errors`, `t_map_get`, `element` |
| Map errors retain `{badmap,Term}` and `{badkey,Key}` | `t_bif_map_get`, `t_bif_map_is_key`, compiler `map_effect` |
| Exact map updates select the first missing key in exact key order | `t_update_exact`, `t_update_exact_large` |
| Guard map updates and map BIFs honor failure labels | Compiler guard `misc` |
| Map comparison distinguishes integer/float and signed-zero keys | `t_map_sort_literals`, compiler `eq`, `term_equivalence` |
| Unary `+/1` is callable and normalizes negative zero | Compiler `infer_relops`, `gh_6410`; focused differential fixture |
| Binary tail extraction preserves the match context | Compiler `shared_sub_bins`, `dec_subidentifiers` |
| Bitstring type checks accept internal match contexts | Compiler `otp_19019` |
| `node/1` rejects non-PID/non-reference arguments | Emulator `pending_errors`; focused differential fixture |
| `apply/2` distinguishes bad funs from invalid argument lists | Emulator `bad_apply`; focused differential fixture |
| Private binary append updates its accumulator in place | Compiler `mixed_zlc`, `zmc`, `filter_guard`, `cartesian`, `strict_binary` |

Focused regressions are retained in
[`fixtures/binary_cases.erl`](../fixtures/binary_cases.erl),
[`fixtures/otp_lib_cases.erl`](../fixtures/otp_lib_cases.erl),
[`test/call-cases.mjs`](../test/call-cases.mjs) and
[`test/map-cases.mjs`](../test/map-cases.mjs).

## Remaining gaps

- OTP 29 native-record creation, access, update and term semantics are not
  implemented.
- Port terms, native drivers, tracing/JIT instrumentation, physical heap
  layout, garbage-collection behavior and reduction accounting are not
  interchangeable with JavaScript execution. Mixed suites need case-level
  applicability decisions.
- Full Common Test lifecycle handling, source-generation fixtures and
  compiler-option matrices are outside this body-level probe.
- Remaining language failures and stress-test timeouts require individual
  investigation; platform limitations must not be used to dismiss ordinary
  Erlang semantic failures.

Generate a fresh report when measuring current results. Historical counts from
an earlier run are not a compatibility guarantee.
