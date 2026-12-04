# BIF inventory: OTP 29.1.3

The initial inventory contains the 553 declarations in
[`bif.tab`](https://github.com/erlang/otp/blob/OTP-29.1.3/erts/emulator/beam/bif.tab)
(SHA-256 `767c92e403a5820c3219159ca7aa63912533c306d308bbf4efd5106bae284b53`) and the three exported
`erlang:apply/2`, `erlang:apply/3` and `erlang:yield/0` built-ins
reported by OTP but absent from that table. It is not yet a complete inventory
of all compiler intrinsics, optional native functions or OTP library functions.
The table includes internal and potentially unavailable declarations; it is not
a public API list. Identities are module/name/arity, including operators.

Runtime and compiler classifications below are collected from an installed
OTP **29.1.3**, using `erlang:is_builtin/3`,
[`erl_internal`](https://github.com/erlang/otp/blob/OTP-29.1.3/lib/stdlib/src/erl_internal.erl)
and [`erl_bifs`](https://github.com/erlang/otp/blob/OTP-29.1.3/lib/compiler/src/erl_bifs.erl).
They are release/build observations, not proof of Beam2JS support.

- **Kind**: `bif`, `ubif`, `hbif` are the upstream table declarations;
  `runtime` denotes the three runtime-discovered entries. In particular,
  `ubif` alone does not mean a function is allowed in a guard.
- **Runtime BIF**: result of `erlang:is_builtin/3`; a negative result for a
  table declaration is retained rather than assuming it is available.
- **Guard**: `BIF` is recognized by `erl_internal:guard_bif/2`; `operator`
  is an arithmetic, boolean or comparison guard operator. `no` means neither
  classifier applies. Guard syntax and individual argument restrictions still
  matter; failure in a guard is not an ordinary propagated exception.
- **Effects**: `optimizer-pure` means OTP's conservative `is_pure/3`
  optimizer list includes it. This is not a security, resource-use, allocation,
  host-independence or complete side-effect guarantee. `?` is unclassified,
  not a claim that the function has side effects. Specific notes identify
  selected observable effects independently of the optimizer classification.
- **Exceptions**: `optimizer-safe` or `always-raises` reflects the
  respective OTP optimizer classifier, not an exhaustive exception contract;
  `?` means not classified. Reasons and exceptional effects require individual
  investigation and differential tests.
- **Host**: known broad dependencies are noted; `?` means not investigated,
  not host-independent. Categories are broad families, not complete semantics.
- **Beam2JS**: `instruction-and-callable` means the corresponding normalized
  instruction (including `send/0` for `!/2`) and external callable BIF are supported for the implemented integer,
  float, atom, list, tuple, bitstring, local PID and local reference terms. Failing list, tuple, binary and
  selected numeric BIFs branch in guards and raise `badarg` in body and callable forms;
  supported arithmetic operators instead raise `badarith`. Comparison
  operators use comparison test instructions in guards.
  `callable-only` means external calls are supported without a specialized BIF instruction.
  `guard-instruction-only` means the listed BIF instruction is supported
  only with a nonzero guard failure label, for the implemented terms.
  `body-and-guard-instruction-only` covers selected zero-label BIF
  instructions and their guard forms.
  `arithmetic-instruction-only` covers both guard and zero-label forms of
  selected arithmetic instructions, including `badarith` failures and the
  supported floating-point-register sequence. Implemented forms are
  tested against OTP in Node and Chromium, including stripped input. The
  instruction-only classifications do not imply callable BIF dispatch; all other entries
  are `not implemented`. This describes BIF semantics, not whether the name
  resolves in the shell: an OTP module, a placeholder, or partial runtime
  handler can still make a call resolve.
- **Applicability**: for `not implemented` entries, `current Beam2JS` means the
  feature fits the existing term and runtime model; `possible extension` needs
  an additional runtime subsystem or host capability; `not applicable` is
  specific to OTP/ERTS internals or native facilities with no Beam2JS equivalent.
  Implemented entries use `—`.

Compiler-recognized or auto-imported functions are not necessarily C BIFs.
For example, `erlang:spawn/1` is recognized by `erl_internal:bif/2`
but `erlang:is_builtin/3` reports false; `lists:map/2` is ordinary Erlang
code, whereas `lists:member/2` is a runtime BIF. Neither compiler recognition
nor being exported by an OTP module alone establishes a BIF implementation.

## Selected OTP behavior

The following observations are backed by the pinned
[`erlang` reference](https://github.com/erlang/otp/blob/OTP-29.1.3/erts/preloaded/src/erlang.erl)
and focused OTP tests; they are not exhaustive exception or resource contracts.
`npm run test:bifs` checks representative direct calls and guard failures.
The [raw BIF fixture](../fixtures/raw_bifs.S) additionally checks selected
guard and exception paths and their raw encodings via `npm run test:opcodes`.

- `=:=/2` returns a boolean atom using exact term equality, including
  distinctions between integers and floats and between signed floating zeroes.
  Its body instruction and callable form are tested against OTP in Node and
  Chromium, including stripped assembly callers. Comparisons are synchronous.
- `==/2`, `/=/2`, `=/=/2`, `</2`, `=</2`, `>/2` and `>=/2`
  return boolean atoms using numeric or exact equality and Erlang term ordering.
  Callable forms and comparison test instructions are tested against OTP in
  Node and Chromium, including stripped assembly callers. Comparisons are synchronous.
- Boolean `not/1`, `and/2`, `or/2` and `xor/2` require boolean
  arguments; invalid inputs branch in guard instructions or raise `badarg`
  in zero-label and callable forms. Both operands of binary operators are
  validated. OTP, Node and Chromium tests cover truth tables, invalid values,
  aliased x/y destinations, external calls and stripped inputs.
- `apply/3` requires atom module/function names and a proper argument list, then
  invokes the named function. Beam2JS supports exported functions in registered
  modules and its supported callable BIFs; the function transfer is a tail
  transfer while any caller continuation remains intact. Invalid argument
  shapes raise `badarg`. `apply/2` invokes a function term with a proper
  argument list. It raises `badarg` for an invalid list, `{badfun,Fun}`
  for a non-function and `{badarity,{Fun,Args}}` for an arity mismatch.
- OTP-generated `module_info/0,1` are ordinary exported module functions backed
  by `erlang:get_module_info/1,2`. Beam2JS supports only the `module` and
  `exports` keys; its `/0` result contains those two fields, not OTP's full
  metadata. Unknown keys raise `badarg`. Export lists are derived from the
  registered module table and sorted by name and arity; metadata such as
  attributes, compile options and MD5 is unavailable.
- `hd/1` and `tl/1` accept nonempty cons cells, including improper lists;
  `length/1` requires a proper list. Invalid inputs tested here raise
  `badarg` in a body. Nonzero-label `length/1` guard instructions are
  tested in OTP, Node and Chromium, including stripped
  [compiler-generated](../fixtures/length_guards.erl) and
  [assembly](../fixtures/raw_length_guards.S) fixtures and 10,000-element
  proper and improper lists. Zero-label forms are tested in
  [body](../fixtures/bif_body.erl) and [assembly](../fixtures/raw_bif_body.S)
  fixtures. Callable forms are also tested through direct and external calls,
  including invalid inputs and stripped input. Traversal is synchronous and can block the host event loop; OTP
  scheduling behavior is not implemented.
- `list_to_tuple/1` and `tuple_to_list/1` preserve element order and
  raise `badarg` for an improper/non-list or non-tuple respectively. Callable
  forms are tested against OTP in Node and Chromium, including stripped
  compiler-generated callers and long lists. Conversion is synchronous and
  OTP resource limits and scheduling behavior are not implemented.
- `subtract/2` removes the first exact-equal occurrence of each right-hand
  list element from the left-hand list, preserving the remaining order and
  duplicates. Improper or non-list operands raise `badarg`.
- `is_record/1` tests OTP native records, not tuple-based records. Beam2JS
  does not represent native-record terms, so the BIF returns `false` for every
  term the runtime can currently construct.
- `decode_packet/3` supports raw, length-prefixed, line, ASN.1, Sun RPC, CDR,
  FastCGI, TPKT, HTTP and TLS packet formats. Incomplete packets return
  `{more,Length}` (or `{more,undefined}` when the required size is unknown);
  malformed packets return `{error,invalid}`, while invalid types, binaries or
  options raise `badarg`. HTTP binary variants return string fields as binaries.
- Callable `integer_to_list/1,2` and `integer_to_binary/1,2` format integers
  using uppercase digits and an optional leading minus. The default base is 10;
  explicit bases must be integers from 2 through 36. Invalid arguments raise
  `badarg`. OTP, Node and Chromium tests cover all bases, large integers,
  invalid inputs, external calls and scheduler yields, including stripped
  callers. Conversion is synchronous and can block the event loop; OTP resource
  limits and scheduling behavior are not implemented. `list_to_integer/1,2`
  are ordinary preloaded Erlang functions, not runtime BIFs.
- Callable `atom_to_list/1` returns the atom name as a list of UTF-8 byte
  integers. Non-atoms raise `badarg`. OTP, Node and Chromium tests cover empty,
  ASCII and Unicode names, direct and external calls, and stripped callers.
  Conversion is synchronous; OTP atom-table limits are not reproduced.
- Callable `atom_to_binary/2` supports `utf8`, `unicode` and `latin1`.
  Invalid inputs and names not representable in Latin-1 raise `badarg`.
  OTP, Node and Chromium tests cover direct and external calls, Unicode names,
  invalid inputs and stripped callers. Conversion is synchronous.
- Callable `binary_to_atom/2` converts a byte-aligned binary using `utf8`,
  `unicode` or `latin1`. It raises `badarg` for non-binaries, partial
  bitstrings, malformed UTF-8 and invalid encodings. OTP, Node and Chromium
  tests cover direct and generated calls, stripped callers and invalid inputs.
- Callable `binary_to_list/1,3` convert a binary to a list of byte integers.
  The three-argument form uses a nonempty, one-based inclusive range. Non-binaries
  and invalid ranges raise `badarg`. OTP, Node and Chromium tests cover empty
  and partial bitstrings, range boundaries, long binaries, external calls and
  scheduler yields, including stripped callers. Conversion is synchronous and
  can block the event loop; OTP resource limits and scheduling behavior are not
  implemented.
- `element/2` uses one-based tuple indexes; a non-tuple or invalid index
  raises `badarg` in a body. `tuple_size/1` returns the number of tuple
  elements and raises `badarg` for a non-tuple. Guard and zero-label
  instructions and callable forms are tested in Node and Chromium, including
  invalid indexes and stripped input.
- `bit_size/1` counts bits and `byte_size/1` rounds the bit length up
  to whole bytes, including for partial-byte bitstrings. Both raise `badarg`
  for non-bitstrings in a body. Their nonzero-label guard instructions are
  tested against OTP in Node and Chromium, including stripped
  [compiler-generated](../fixtures/length_guards.erl) and
  [assembly](../fixtures/raw_length_guards.S) fixtures. Zero-label forms are
  tested in [body](../fixtures/bif_body.erl) and
  [assembly](../fixtures/raw_bif_body.S) fixtures. Callable forms are tested
  through direct and external calls in both hosts, including stripped input.
- `map_get/2` raises `{badkey,Key}` for an absent key and `{badmap,Map}`
  for a non-map. `is_map_key/2` returns `false` for an absent key, while it
  and `map_size/1` raise `{badmap,Map}` for a non-map. Map lookups use
  exact key equivalence, including integer versus float and the signs of float
  zero; compound keys match by their term contents.
- `maps:get/2` and `maps:is_key/2` are runtime BIFs with the corresponding
  lookup and error behavior, but are not classified as guard BIFs.
  `maps:get/3` is an ordinary OTP function rather than a runtime BIF; it
  returns its default for a missing key and raises `{badmap,Map}` for a
  non-map. The [map guard fixture](../fixtures/bif_map_guards.erl) checks
  successful and failing `erlang` guard calls, including stripped input.
- Unary `+/1` and `-/1` and binary `+/2`, `-/2` and `*/2` accept numbers;
  non-numbers and floating-point overflow raise `badarith` in a body. Integer
  results can exceed machine word size and mixed integer/float arithmetic
  yields a float. Nonzero-label guard forms are tested against OTP in Node
  and Chromium using [compiler-generated](../fixtures/arithmetic_guards.erl)
  and [assembly](../fixtures/raw_arithmetic_guards.S) fixtures, including
  stripped input. Zero-label forms and floating-register arithmetic are tested
  in [body](../fixtures/arithmetic_body.erl) and
  [assembly](../fixtures/raw_arithmetic_body.S) and
  [floating-register](../fixtures/raw_float_registers.S) fixtures, including
  signed zero and overflow. Callable forms, including external calls, are tested
  in Node and Chromium. OTP resource limits and scheduling are not implemented.
- `abs/1` accepts integers and floats, preserves their type and turns
  negative float zero into positive zero; non-numbers raise `badarg` in a
  body. Nonzero-label guard instructions are tested in the same arithmetic
  fixtures, including large integers, subnormals, aliased destinations and
  stripped input. Zero-label forms are tested in the body and assembly fixtures
  above; callable forms are tested in Node and Chromium, including external
  tail calls from [assembly](../fixtures/raw_bif_body.S).
  OTP resource limits and scheduling are not implemented.
- `trunc/1`, `round/1`, `floor/1` and `ceil/1` accept integers and
  floats and return integers; non-numbers raise `badarg` in a body.
  `trunc/1` rounds toward zero, `round/1` rounds to the nearest integer
  with ties away from zero, and `floor/1` and `ceil/1` round down and up.
  Nonzero-label guards are tested in the same arithmetic fixtures, including
  half-integer boundaries, signed zeros, large numbers, aliased destinations
  and stripped input. Zero-label forms are tested in the body and assembly
  fixtures above; callable forms are tested in Node and Chromium.
  OTP resource limits and scheduling are not implemented.
- `float/1` converts an integer to a float or returns a float unchanged,
  including the sign of zero. Non-numbers and integer-to-float overflow raise
  `badarg` in a body. Nonzero-label guards are tested in the same arithmetic
  fixtures, including conversion rounding and overflow boundaries, aliased
  destinations and stripped input. Zero-label forms are tested in the body
  and assembly fixtures above; callable forms are tested in Node and Chromium,
  including external non-tail calls. OTP resource limits and scheduling are not implemented.
- Binary `//2` converts both operands to floats and always returns a float.
  Non-numbers, zero divisors, integer-to-float conversion overflow and float
  result overflow raise `badarith` in a body. Its nonzero-label guard
  instructions are tested in the same arithmetic fixtures, including signed
  zeros, subnormals, conversion boundaries, destination aliasing and stripped
  input. Zero-label instruction forms are tested in
  [assembly](../fixtures/raw_arithmetic_body.S), while the floating-register
  sequence for ordinary division is tested in the
  [body](../fixtures/arithmetic_body.erl) and
  [assembly](../fixtures/raw_float_registers.S) fixtures. Callable forms are
  tested in Node and Chromium. OTP resource limits and scheduling are not implemented.
- `band/2`, `bor/2`, `bxor/2` and `bnot/1` operate on signed
  integers and raise `badarith` for non-integers in a body. Their
  nonzero-label guard instructions are tested against OTP in Node and
  Chromium, including stripped [compiler-generated](../fixtures/bitwise_guards.erl)
  and [assembly](../fixtures/raw_bitwise_guards.S) fixtures. Zero-label forms
  are tested in [body](../fixtures/arithmetic_body.erl) and
  [assembly](../fixtures/raw_arithmetic_body.S) fixtures. Callable forms are
  tested against OTP in Node and Chromium, including stripped external callers.
  OTP resource limits,
  garbage collection and scheduling are not implemented.
- Integer `div/2` truncates toward zero and `rem/2` has the dividend's
  sign; zero divisors and non-integers raise `badarith` in a body. Their
  nonzero-label guard instructions are tested against OTP in Node and
  Chromium, including stripped [compiler-generated](../fixtures/integer_guards.erl)
  and [assembly](../fixtures/raw_integer_guards.S) fixtures. Zero-label forms
  are tested in the same body and assembly fixtures. Callable forms are tested
  against OTP in Node and Chromium, including stripped external callers.
  OTP resource and scheduling behavior are not implemented.
- `binary_part/2` and `binary_part/3` use a zero-based start; the
  two-argument form accepts a `{Start,Length}` tuple. A negative length selects bytes
  preceding that start; a valid empty range is allowed. Invalid types,
  non-byte-aligned bitstrings and out-of-bounds ranges tested here raise
  `badarg` in a body. Their nonzero-label guard instructions are tested in
  OTP, Node and Chromium with [compiler-generated](../fixtures/guard_bifs.erl)
  and [assembly](../fixtures/raw_guard_bifs.S) fixtures, including stripped
  input. Zero-label and callable forms are tested in the body and assembly
  fixtures above, including direct calls and propagated errors. Successful
  slices copy synchronously.
- `self/0` returns the calling process's PID; distinct processes have
  distinct live identities. It depends on a process runtime, not a pure
  host-value conversion. Beam2JS supports the instruction and callable forms,
  plus `is_pid/1` and PID type-test instructions for local process identities.
  Tests cover yields, calls, terminated processes and reentrant host invocations
  in Node and Chromium, including stripped input. PID ordering within the runtime
  is an implementation-defined local order, not a distributed OTP identity.
- `is_process_alive/1` returns whether a local PID identifies a live process,
  and raises `badarg` for non-PIDs or non-local PIDs. Callable forms are tested
  for runnable, executing, completed and failed processes in Node and Chromium,
  including stripped input. Cross-runtime PIDs are treated as non-local.
- `process_info/2` supports local PID queries for `messages`,
  `message_queue_len`, `dictionary`, `{dictionary, Key}`,
  `registered_name` and cooperative scheduler `status`, individually or
  in an ordered list. Dead local PIDs return `undefined`; invalid PIDs and
  item specifications raise `badarg`. Other valid items produce a host
  diagnostic for live processes. OTP, Node and Chromium tests cover snapshots,
  ordering, lifecycle and invalid arguments, including stripped input.
  Cross-scheduler signals and the remaining information items are unsupported.
- `make_ref/0` creates an opaque unique local reference; `is_reference/1`
  supports callable, body and guard forms. OTP, Node and Chromium tests cover
  uniqueness, equality, ordering relative to atoms and PIDs, and messaging,
  including stripped input. Reference ordering within Beam2JS is local and
  implementation-defined; distributed identity and serialization are unsupported.
- `get/0,1`, `get_keys/0,1`, `put/2` and `erase/0,1` operate on a
  process-local dictionary. Keys and value filters use exact term equality;
  list order is unspecified. The compiler-generated `get/1` instruction
  and callable forms are tested in OTP, Node and Chromium, including stripped
  input. Dictionary scans and term comparisons execute synchronously.
- `spawn/3` returns a new PID and schedules a local child; non-atom module or
  function arguments and improper argument lists raise `badarg` in the parent.
  Tests cover direct, tail and non-tail calls in Node and Chromium, including
  stripped input. Missing or private targets and more than 255 arguments fail
  asynchronously with a host diagnostic, rather than OTP's `undef`. Argument
  traversal is synchronous. `spawn_link/3` additionally links the child.
  The non-BIF `spawn/1`, `spawn_link/1` and `spawn_monitor/1,3` from
  `erlang.erl` are also provided by the runtime.
- `link/1`, `unlink/1`, `monitor/2`, `demonitor/1,2`, `exit/2`
  and `process_flag(trap_exit, Bool)` implement local link and monitor
  signals: abnormal exits propagate to linked processes, trapping processes
  receive `{'EXIT', Pid, Reason}`, `kill` is untrappable and is seen as
  `killed`, and monitors deliver `{'DOWN', Ref, process, Object, Reason}`,
  including `noproc` for dead or unregistered targets. `demonitor/2`
  supports `flush` and `info`. `error/1,2`, `exit/1`, `throw/1`
  and `raise/3` raise exceptions that Erlang `try` and `catch`
  handle; uncaught exceptions produce OTP exit reasons with
  `{Module, Function, Arity, []}` stack traces. Forty scenarios are compared
  with OTP in `test/process-link-cases.mjs`. Distributed signals are
  unsupported.
- `register/2`, `unregister/1`, `whereis/1` and `registered/0`
  support local process names. A process may have one name, which is removed
  when it exits. Registry behavior and invalid inputs are tested against OTP
  in Node and Chromium, including stripped input. Ports and distributed
  registries are unsupported.
- `!/2` and `send/2` return the sent term and append it to a live local
  PID or registered name's mailbox; a dead local PID discards the message. Invalid destinations
  and unregistered atoms raise `badarg`. Distributed PIDs and registered-name
  node tuples are unsupported. The `send` instruction and callable forms are
  tested against OTP in Node and Chromium, including stripped input and per-sender
  ordering.
- `send_after/3,4` and `start_timer/3,4` schedule messages to local PIDs or names and
  return references. The four-argument forms accept relative and absolute
  deadlines using the runtime clock; `monotonic_time/0,1` reads that clock.
  `read_timer/1` and `cancel_timer/1` return remaining
  milliseconds or `false`. Their two-argument forms also support asynchronous
  access and, for cancellation, suppressing result information.
  PID-addressed timers are canceled when the destination
  exits; names are resolved when the timer expires.
  OTP, Node and Chromium tests cover delivery and cancellation, including
  stripped input. Relative delays and future absolute deadlines more than
  4294967295 milliseconds away, or absolute deadlines outside safe-integer
  precision, produce host diagnostics. Distributed timers are unsupported.
- OTP emits a non-failing `bif` instruction for direct body calls to the
  seven predicates in [this fixture](../fixtures/bif_predicates.erl) and
  `is_list/1` in the [list fixture](../fixtures/list_slice.erl) and
  `is_tuple/1` in the [tuple fixture](../fixtures/tuple_slice.erl).
  Beam2JS lowers these instructions for supported terms to Erlang `true` or
  `false` atoms. Selected register and literal operands are also checked in
  [assembly](../fixtures/raw_predicate_bifs.S), in Node and Chromium against
  OTP, including stripped input. All nine are also callable through external
  calls or the host invocation API; [assembly](../fixtures/raw_bif_body.S)
  tests tail and non-tail calls. Built-ins take precedence over a registered
  `erlang` function of the same name and arity. `is_list/1` accepts improper cons cells.
  `is_binary/1` accepts bitstrings whose length is divisible by eight;
  `is_bitstring/1` accepts partial-byte bitstrings too.

Failure of these guard BIFs or operators in a guard fails the guard rather than
propagating the body exception. Apart from the type predicates, process and message BIFs and the
list, tuple, binary and numeric BIFs above, the Beam2JS runtime does not implement these
callable BIFs. Beam2JS lowers the nonzero-label `hd/1`, `tl/1`, `length/1`,
`tuple_size/1`, `element/2`, `bit_size/1`, `byte_size/1` and
`binary_part/2` and `binary_part/3` guard
instructions for supported terms, with differential coverage from the
[guard fixture](../fixtures/guard_bifs.erl), [size fixture](../fixtures/length_guards.erl)
and their assembly fixtures. Their zero-label forms are supported and raise
`badarg` on invalid inputs.

OTP implements `lists:reverse/2`, `lists:member/2`, `lists:keyfind/3`,
`lists:keymember/3` and `lists:keysearch/3` as BIFs; their bodies in
`lists.beam` only call `erlang:nif_error/1`. When a module named `lists`
registers, the runtime replaces those five functions with JavaScript
implementations, so OTP's own `lists.beam` compiles and runs unchanged. The
[lists fixture](../fixtures/lists_cases.erl) compares every exported `lists`
function with OTP, including `erlang:++/2`, `erlang:--/2`,
`erlang:setelement/3`, `erlang:float_to_list/1` and `erlang:is_function/2`.

Regenerate or verify using the exact upstream file and OTP 29.1.3:

```sh
node tools/bif-inventory.mjs /path/to/otp/erts/emulator/beam/bif.tab > docs/bifs-otp-29.1.3.md
node tools/bif-inventory.mjs --check /path/to/otp/erts/emulator/beam/bif.tab
```

| Module | Name/arity | Kind | Runtime BIF | Category | Guard | Effects | Exceptions | Host | Beam2JS | Applicability |
| --- | --- | --- | :-: | --- | --- | --- | --- | --- | --- | --- |
| `atomics` | `add/3` | bif | yes | shared atomic state | no | ? | ? | ? | callable-only | — |
| `atomics` | `add_get/3` | bif | yes | shared atomic state | no | ? | ? | ? | callable-only | — |
| `atomics` | `compare_exchange/4` | bif | yes | shared atomic state | no | ? | ? | ? | callable-only | — |
| `atomics` | `exchange/3` | bif | yes | shared atomic state | no | ? | ? | ? | callable-only | — |
| `atomics` | `get/2` | bif | yes | shared atomic state | no | ? | ? | ? | callable-only | — |
| `atomics` | `info/1` | bif | yes | shared atomic state | no | ? | ? | ? | callable-only | — |
| `atomics` | `put/3` | bif | yes | shared atomic state | no | ? | ? | ? | callable-only | — |
| `binary` | `at/2` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `compile_pattern/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `copy/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `copy/2` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `decode_unsigned/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `decode_unsigned/2` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `encode_unsigned/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `encode_unsigned/2` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `first/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `last/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `list_to_bin/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `longest_common_prefix/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `longest_common_suffix/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `match/2` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `match/3` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `matches/2` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `matches/3` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `part/2` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `part/3` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `referenced_byte_size/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `split/2` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `binary` | `split/3` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `code` | `coverage_support/0` | bif | yes | module / code | no | ? | ? | ? | not implemented | possible extension |
| `code` | `get_coverage/2` | bif | yes | module / code | no | ? | ? | ? | not implemented | possible extension |
| `code` | `get_coverage_mode/0` | bif | yes | module / code | no | ? | ? | ? | not implemented | possible extension |
| `code` | `get_coverage_mode/1` | bif | yes | module / code | no | ? | ? | ? | not implemented | possible extension |
| `code` | `get_debug_info/1` | bif | yes | module / code | no | ? | ? | ? | not implemented | possible extension |
| `code` | `reset_coverage/1` | bif | yes | module / code | no | ? | ? | ? | not implemented | possible extension |
| `code` | `set_coverage_mode/1` | bif | yes | module / code | no | ? | ? | ? | not implemented | possible extension |
| `erl_ddll` | `demonitor/1` | bif | yes | native driver | no | ? | ? | OS / host | not implemented | not applicable |
| `erl_ddll` | `format_error_int/1` | bif | yes | native driver | no | ? | ? | OS / host | not implemented | not applicable |
| `erl_ddll` | `info/2` | bif | yes | native driver | no | ? | ? | OS / host | not implemented | not applicable |
| `erl_ddll` | `loaded_drivers/0` | bif | yes | native driver | no | ? | ? | OS / host | not implemented | not applicable |
| `erl_ddll` | `monitor/2` | bif | yes | native driver | no | ? | ? | OS / host | not implemented | not applicable |
| `erl_ddll` | `try_load/3` | bif | yes | native driver | no | ? | ? | OS / host | not implemented | not applicable |
| `erl_ddll` | `try_unload/2` | bif | yes | native driver | no | ? | ? | OS / host | not implemented | not applicable |
| `erl_debugger` | `breakpoint/3` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `breakpoints/1` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `breakpoints/3` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `instrumentations/0` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `peek_stack_frame_slot/4` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `peek_xreg/3` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `register/1` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `stack_frames/2` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `supported/0` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `toggle_instrumentations/1` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `unregister/2` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `whereis/0` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erl_debugger` | `xregs_count/1` | bif | yes | debugger | no | ? | ? | ? | not implemented | not applicable |
| `erlang` | `!/2` | bif | yes | message / timer | no | sends a message to a local PID or registered name | badarg for invalid destination | process runtime | instruction-and-callable | — |
| `erlang` | `*/2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-number input or float overflow | ? | instruction-and-callable | — |
| `erlang` | `++/2` | bif | yes | list / tuple | no | optimizer-pure | badarg for improper or non-list left operand | ? | callable-only | — |
| `erlang` | `+/1` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-number input | ? | instruction-and-callable | — |
| `erlang` | `+/2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-number input or float overflow | ? | instruction-and-callable | — |
| `erlang` | `--/2` | bif | yes | list / tuple | no | optimizer-pure | badarg for improper or non-list operands | ? | callable-only | — |
| `erlang` | `-/1` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-number input | ? | instruction-and-callable | — |
| `erlang` | `-/2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-number input or float overflow | ? | instruction-and-callable | — |
| `erlang` | `//2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-number input, zero divisor or float conversion/result overflow | ? | instruction-and-callable | — |
| `erlang` | `/=/2` | ubif | yes | comparison | operator | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `</2` | ubif | yes | comparison | operator | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `=/=/2` | ubif | yes | comparison | operator | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `=:=/2` | ubif | yes | comparison | operator | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `=</2` | ubif | yes | comparison | operator | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `==/2` | ubif | yes | comparison | operator | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `>/2` | ubif | yes | comparison | operator | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `>=/2` | ubif | yes | comparison | operator | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `abs/1` | ubif | yes | number | BIF | optimizer-pure | badarg for non-number input | ? | instruction-and-callable | — |
| `erlang` | `adler32/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `adler32/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `adler32_combine/3` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `alias/1` | bif | yes | signal / monitor | no | ? | ? | ? | callable-only | — |
| `erlang` | `and/2` | ubif | yes | boolean | operator | optimizer-pure | badarg for non-boolean input | ? | instruction-and-callable | — |
| `erlang` | `append/2` | bif | yes | list / tuple | no | ? | ? | ? | callable-only | — |
| `erlang` | `append_element/2` | bif | yes | tuple | no | ? | ? | ? | callable-only | — |
| `erlang` | `apply/2` | runtime | yes | function / call | no | ? | badarg for invalid argument list; {badfun,Fun} for non-fun; {badarity,{Fun,Args}} for wrong arity | registered modules | callable-only | — |
| `erlang` | `apply/3` | runtime | yes | function / call | no | ? | badarg for invalid module/function/arguments | registered modules | callable-only | — |
| `erlang` | `atom_to_binary/2` | bif | yes | conversion / encoding | no | optimizer-pure | badarg for non-atom input, invalid encoding or unrepresentable Latin-1 | ? | callable-only | — |
| `erlang` | `atom_to_list/1` | bif | yes | conversion / encoding | no | optimizer-pure | badarg for non-atom input | runtime atom value | callable-only | — |
| `erlang` | `band/2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-integer input | ? | instruction-and-callable | — |
| `erlang` | `binary_part/2` | ubif | yes | binary / bitstring | BIF | optimizer-pure | badarg for invalid arguments or out-of-bounds range | ? | instruction-and-callable | — |
| `erlang` | `binary_part/3` | ubif | yes | binary / bitstring | BIF | optimizer-pure | badarg for invalid arguments or out-of-bounds range | ? | instruction-and-callable | — |
| `erlang` | `binary_to_atom/2` | ubif | yes | conversion / encoding | no | optimizer-pure | badarg for non-binary input, partial bitstrings, malformed UTF-8 or invalid encoding | ? | callable-only | — |
| `erlang` | `binary_to_existing_atom/2` | ubif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `binary_to_float/1` | bif | yes | conversion / encoding | no | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `binary_to_list/1` | bif | yes | conversion / encoding | no | optimizer-pure | badarg for non-binary input | ? | callable-only | — |
| `erlang` | `binary_to_list/3` | bif | yes | conversion / encoding | no | optimizer-pure | badarg for non-binary input or invalid range | ? | callable-only | — |
| `erlang` | `binary_to_term/1` | bif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `binary_to_term/2` | bif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `bit_size/1` | ubif | yes | binary / bitstring | BIF | optimizer-pure | badarg for non-bitstring input | ? | instruction-and-callable | — |
| `erlang` | `bitstring_to_list/1` | bif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `bnot/1` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-integer input | ? | instruction-and-callable | — |
| `erlang` | `bor/2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-integer input | ? | instruction-and-callable | — |
| `erlang` | `bsl/2` | ubif | yes | arithmetic | operator | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `bsr/2` | ubif | yes | arithmetic | operator | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `bump_reductions/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `bxor/2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for non-integer input | ? | instruction-and-callable | — |
| `erlang` | `byte_size/1` | ubif | yes | binary / bitstring | BIF | optimizer-pure | badarg for non-bitstring input | ? | instruction-and-callable | — |
| `erlang` | `call_on_load_function/1` | bif | yes | module / native loading | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `cancel_timer/1` | bif | yes | message / timer | no | cancels a timer | badarg for non-reference | clock / scheduler | callable-only | — |
| `erlang` | `cancel_timer/2` | bif | yes | message / timer | no | cancels a timer, optionally asynchronously | badarg for non-reference or invalid options | clock / scheduler | callable-only | — |
| `erlang` | `ceil/1` | ubif | yes | number | BIF | optimizer-pure | badarg for non-number input | ? | instruction-and-callable | — |
| `erlang` | `check_old_code/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `crc32/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `crc32/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `crc32_combine/3` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `date/0` | bif | yes | clock / calendar | no | ? | optimizer-safe | clock / scheduler | callable-only | — |
| `erlang` | `decode_packet/3` | bif | yes | binary / bitstring | no | ? | badarg for invalid type, binary or options; {error,invalid} for malformed packets | ? | callable-only | — |
| `erlang` | `delete_element/2` | bif | yes | tuple | no | ? | ? | ? | callable-only | — |
| `erlang` | `delete_module/1` | bif | yes | module / native loading | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `demonitor/1` | bif | yes | signal / monitor | no | ? | ? | ? | callable-only | — |
| `erlang` | `demonitor/2` | bif | yes | signal / monitor | no | ? | ? | ? | callable-only | — |
| `erlang` | `display/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `display_string/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `dist_ctrl_get_data/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `dist_ctrl_get_data_notification/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `dist_ctrl_get_opt/2` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `dist_ctrl_input_handler/2` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `dist_ctrl_put_data/2` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `dist_ctrl_set_opt/3` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `dist_get_stat/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `div/2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for zero divisor or non-integer input | ? | instruction-and-callable | — |
| `erlang` | `dt_append_vm_tag_data/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erlang` | `dt_get_tag/0` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erlang` | `dt_get_tag_data/0` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erlang` | `dt_prepend_vm_tag_data/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erlang` | `dt_put_tag/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erlang` | `dt_restore_tag/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erlang` | `dt_spread_tag/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erlang` | `element/2` | ubif | yes | tuple | BIF | optimizer-pure | badarg for invalid index or non-tuple | ? | instruction-and-callable | — |
| `erlang` | `erase/0` | bif | yes | process dictionary | no | clears the calling process dictionary | ? | process runtime | callable-only | — |
| `erlang` | `erase/1` | hbif | yes | process dictionary | no | removes a key from the calling process dictionary | ? | process runtime | callable-only | — |
| `erlang` | `error/1` | bif | yes | exception / signal | no | ? | always-raises | ? | callable-only | — |
| `erlang` | `error/2` | bif | yes | exception / signal | no | ? | always-raises | ? | callable-only | — |
| `erlang` | `error/3` | bif | yes | exception / signal | no | ? | raises the supplied reason; arguments and error_info are not modeled | ? | callable-only | — |
| `erlang` | `exit/1` | bif | yes | exception / signal | no | ? | always-raises | ? | callable-only | — |
| `erlang` | `exit/2` | bif | yes | exception / signal | no | ? | ? | ? | callable-only | — |
| `erlang` | `exit/3` | bif | yes | exception / signal | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `exit_signal/2` | bif | yes | signal / monitor | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `exit_signal/3` | bif | yes | signal / monitor | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `external_size/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `external_size/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `finish_after_on_load/2` | bif | yes | module / native loading | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `finish_loading/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `float/1` | ubif | yes | number | BIF | optimizer-pure | badarg for non-number input or integer-to-float overflow | ? | instruction-and-callable | — |
| `erlang` | `float_to_binary/1` | bif | yes | conversion / encoding | no | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `float_to_binary/2` | bif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `float_to_list/1` | bif | yes | conversion / encoding | no | optimizer-pure | badarg for non-float input | ? | callable-only | — |
| `erlang` | `float_to_list/2` | bif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `floor/1` | ubif | yes | number | BIF | optimizer-pure | badarg for non-number input | ? | instruction-and-callable | — |
| `erlang` | `fun_info/2` | bif | yes | function / call | no | ? | ? | ? | callable-only | — |
| `erlang` | `fun_info_mfa/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `fun_to_list/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `function_exported/3` | bif | yes | module / native loading | no | ? | ? | ? | callable-only | — |
| `erlang` | `get/0` | bif | yes | process dictionary | no | reads the calling process dictionary | optimizer-safe | process runtime | callable-only | — |
| `erlang` | `get/1` | bif | yes | process dictionary | no | reads a key from the calling process dictionary | optimizer-safe | process runtime | instruction-and-callable | — |
| `erlang` | `get_keys/0` | bif | yes | process dictionary | no | lists the calling process dictionary keys | ? | process runtime | callable-only | — |
| `erlang` | `get_keys/1` | bif | yes | process dictionary | no | lists keys with an exact matching value | optimizer-safe | process runtime | callable-only | — |
| `erlang` | `get_module_info/1` | bif | yes | module / native loading | no | ? | badarg for unavailable module | registered modules | callable-only | — |
| `erlang` | `get_module_info/2` | bif | yes | module / native loading | no | ? | badarg for unavailable module or key | registered modules | callable-only | — |
| `erlang` | `group_leader/0` | bif | yes | process / scheduling | no | ? | optimizer-safe | ? | callable-only | — |
| `erlang` | `halt/2` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `has_prepared_code_on_load/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `hd/1` | ubif | yes | list / tuple | BIF | optimizer-pure | badarg for empty or non-cons input | ? | instruction-and-callable | — |
| `erlang` | `hibernate/3` | hbif | yes | process / scheduling | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `insert_element/3` | bif | yes | tuple | no | ? | ? | ? | callable-only | — |
| `erlang` | `integer_to_binary/1` | bif | yes | conversion / encoding | no | optimizer-pure | badarg for non-integer input | ? | callable-only | — |
| `erlang` | `integer_to_binary/2` | bif | yes | conversion / encoding | no | ? | badarg for non-integer input or invalid base | ? | callable-only | — |
| `erlang` | `integer_to_list/1` | bif | yes | conversion / encoding | no | optimizer-pure | badarg for non-integer input | ? | callable-only | — |
| `erlang` | `integer_to_list/2` | bif | yes | conversion / encoding | no | ? | badarg for non-integer input or invalid base | ? | callable-only | — |
| `erlang` | `iolist_size/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `erlang` | `iolist_to_binary/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `erlang` | `iolist_to_iovec/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `is_atom/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_binary/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_bitstring/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_boolean/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_builtin/3` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `is_float/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_function/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_function/2` | ubif | yes | type test | BIF | optimizer-pure | badarg for negative or non-integer arity | ? | instruction-and-callable | — |
| `erlang` | `is_integer/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_integer/3` | ubif | yes | type test | BIF | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `is_list/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_map/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_map_key/2` | ubif | yes | map | BIF | optimizer-pure | {badmap,Map} for non-map | ? | instruction-and-callable | — |
| `erlang` | `is_number/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_pid/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_port/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | not implemented | possible extension |
| `erlang` | `is_process_alive/1` | bif | yes | process / scheduling | no | reads process liveness | badarg for non-PID or non-local PID | process runtime | callable-only | — |
| `erlang` | `is_record/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | callable-only | — |
| `erlang` | `is_record/2` | ubif | yes | type test | BIF | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `is_record/3` | ubif | yes | type test | BIF | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `is_reference/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `is_tuple/1` | ubif | yes | type test | BIF | optimizer-pure | optimizer-safe | ? | instruction-and-callable | — |
| `erlang` | `length/1` | ubif | yes | list / tuple | BIF | optimizer-pure | badarg for improper or non-list input | ? | instruction-and-callable | — |
| `erlang` | `link/1` | bif | yes | signal / monitor | no | ? | ? | ? | callable-only | — |
| `erlang` | `link/2` | bif | yes | signal / monitor | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `list_to_atom/1` | ubif | yes | conversion / encoding | no | optimizer-pure; may add a permanent atom to the global atom table | ? | ? | callable-only | — |
| `erlang` | `list_to_binary/1` | bif | yes | binary / bitstring | no | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `list_to_bitstring/1` | bif | yes | binary / bitstring | no | ? | ? | ? | callable-only | — |
| `erlang` | `list_to_existing_atom/1` | ubif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `list_to_float/1` | bif | yes | conversion / encoding | no | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `list_to_pid/1` | bif | yes | ? | no | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `list_to_port/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `list_to_ref/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `list_to_tuple/1` | bif | yes | list / tuple | no | optimizer-pure | badarg for improper or non-list input | ? | callable-only | — |
| `erlang` | `load_nif/2` | bif | yes | module / native loading | no | downloads a JavaScript NIF and atomically replaces existing caller functions | badarg for invalid name; error tuple on load failure | trusted ES modules; scheduled processes only; not native ABI | callable-only | — |
| `erlang` | `loaded/0` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `localtime/0` | bif | yes | clock / calendar | no | ? | ? | clock / scheduler | callable-only | — |
| `erlang` | `localtime_to_universaltime/2` | bif | yes | clock / calendar | no | ? | ? | ? | callable-only | — |
| `erlang` | `make_fun/3` | bif | yes | function / call | no | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `make_ref/0` | bif | yes | identity / uniqueness | no | creates a unique local reference | optimizer-safe | runtime identity | callable-only | — |
| `erlang` | `make_tuple/2` | bif | yes | tuple | no | ? | ? | ? | callable-only | — |
| `erlang` | `make_tuple/3` | bif | yes | tuple | no | ? | ? | ? | callable-only | — |
| `erlang` | `map_get/2` | ubif | yes | map | BIF | optimizer-pure | {badkey,Key} if absent; {badmap,Map} for non-map | ? | instruction-and-callable | — |
| `erlang` | `map_size/1` | ubif | yes | map | BIF | ? | {badmap,Map} for non-map | ? | instruction-and-callable | — |
| `erlang` | `match_spec_test/3` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `max/2` | ubif | yes | ? | BIF | optimizer-pure | optimizer-safe | ? | callable-only | — |
| `erlang` | `md5/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `md5_final/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `md5_init/0` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `md5_update/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `min/2` | ubif | yes | ? | BIF | optimizer-pure | optimizer-safe | ? | callable-only | — |
| `erlang` | `module_loaded/1` | bif | yes | module / native loading | no | ? | ? | ? | callable-only | — |
| `erlang` | `monitor/2` | bif | yes | signal / monitor | no | ? | ? | ? | callable-only | — |
| `erlang` | `monitor/3` | bif | yes | signal / monitor | no | ? | ? | ? | callable-only | — |
| `erlang` | `monitor_node/2` | bif | yes | distribution | no | ? | ? | native / distribution | not implemented | possible extension |
| `erlang` | `monitor_node/3` | bif | yes | distribution | no | ? | ? | native / distribution | not implemented | possible extension |
| `erlang` | `monotonic_time/0` | bif | yes | clock / calendar | no | reads the runtime monotonic clock | ? | clock / scheduler | callable-only | — |
| `erlang` | `monotonic_time/1` | bif | yes | clock / calendar | no | reads the runtime monotonic clock in the requested unit | badarg for invalid time unit | clock / scheduler | callable-only | — |
| `erlang` | `nif_error/1` | bif | yes | exception | no | raises the supplied reason when a NIF fallback executes | ErlangError with supplied reason | process runtime | callable-only | — |
| `erlang` | `nif_error/2` | bif | yes | exception | no | raises the supplied reason; argument-list stack metadata is not modeled | ErlangError with supplied reason | process runtime | callable-only | — |
| `erlang` | `node/0` | ubif | yes | distribution | BIF | ? | optimizer-safe | ? | callable-only | — |
| `erlang` | `node/1` | ubif | yes | distribution | BIF | ? | ? | ? | callable-only | — |
| `erlang` | `nodes/0` | bif | yes | distribution | no | ? | optimizer-safe | native / distribution | callable-only | — |
| `erlang` | `nodes/1` | bif | yes | distribution | no | ? | ? | native / distribution | callable-only | — |
| `erlang` | `nodes/2` | bif | yes | distribution | no | ? | ? | native / distribution | callable-only | — |
| `erlang` | `not/1` | ubif | yes | boolean | operator | optimizer-pure | badarg for non-boolean input | ? | instruction-and-callable | — |
| `erlang` | `now/0` | bif | yes | clock / calendar | no | ? | ? | clock / scheduler | callable-only | — |
| `erlang` | `or/2` | ubif | yes | boolean | operator | optimizer-pure | badarg for non-boolean input | ? | instruction-and-callable | — |
| `erlang` | `phash/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `phash2/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `phash2/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `pid_to_list/1` | bif | yes | ? | no | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `port_get_data/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `port_set_data/2` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `port_to_list/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `ports/0` | bif | yes | ? | no | ? | optimizer-safe | ? | callable-only | — |
| `erlang` | `posixtime_to_universaltime/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `pre_loaded/0` | bif | yes | ? | no | ? | optimizer-safe | ? | callable-only | — |
| `erlang` | `process_flag/2` | bif | yes | process / scheduling | no | ? | ? | ? | callable-only | — |
| `erlang` | `process_info/1` | hbif | yes | process / scheduling | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `process_info/2` | hbif | yes | process / scheduling | no | reads selected local process state | badarg for invalid PID or item | process runtime | callable-only | — |
| `erlang` | `processes/0` | bif | yes | process / scheduling | no | ? | optimizer-safe | ? | callable-only | — |
| `erlang` | `put/2` | hbif | yes | process dictionary | no | updates the calling process dictionary | ? | process runtime | callable-only | — |
| `erlang` | `raise/3` | bif | yes | exception / signal | no | ? | ? | ? | callable-only | — |
| `erlang` | `read_timer/1` | bif | yes | message / timer | no | reads remaining timer time | badarg for non-reference | clock / scheduler | callable-only | — |
| `erlang` | `read_timer/2` | bif | yes | message / timer | no | reads remaining timer time, optionally asynchronously | badarg for non-reference or invalid options | clock / scheduler | callable-only | — |
| `erlang` | `ref_to_list/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `register/2` | bif | yes | process registry | no | registers a local process name | badarg for invalid or already registered name or process | process runtime | callable-only | — |
| `erlang` | `registered/0` | bif | yes | process registry | no | lists local registered names | optimizer-safe | process runtime | callable-only | — |
| `erlang` | `rem/2` | ubif | yes | arithmetic | operator | optimizer-pure | badarith for zero divisor or non-integer input | ? | instruction-and-callable | — |
| `erlang` | `resume_process/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `round/1` | ubif | yes | number | BIF | optimizer-pure | badarg for non-number input | ? | instruction-and-callable | — |
| `erlang` | `self/0` | ubif | yes | process / scheduling | BIF | reads calling process identity | optimizer-safe | process runtime | instruction-and-callable | — |
| `erlang` | `send/2` | bif | yes | message / timer | no | sends a message to a local PID or registered name | badarg for invalid destination | process runtime | callable-only | — |
| `erlang` | `send/3` | bif | yes | message / timer | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `send_after/3` | bif | yes | message / timer | no | schedules a message to a local PID or name | badarg for negative or non-integer delay or invalid destination | clock / scheduler | callable-only | — |
| `erlang` | `send_after/4` | bif | yes | message / timer | no | schedules a relative or absolute message to a local PID or name | badarg for invalid arguments or options | clock / scheduler | callable-only | — |
| `erlang` | `seq_trace/2` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `seq_trace_info/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `seq_trace_print/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `seq_trace_print/2` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `setelement/3` | bif | yes | tuple | no | optimizer-pure | badarg for invalid index or non-tuple | ? | callable-only | — |
| `erlang` | `setnode/2` | bif | yes | distribution | no | ? | ? | native / distribution | not implemented | possible extension |
| `erlang` | `size/1` | ubif | yes | ? | BIF | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `spawn/3` | bif | yes | process / scheduling | no | schedules a local process | badarg for non-atom module/function or improper argument list | process runtime | callable-only | — |
| `erlang` | `spawn_link/3` | bif | yes | process / scheduling | no | schedules a linked local process | badarg for non-atom module/function or improper argument list | process runtime | callable-only | — |
| `erlang` | `spawn_opt/4` | bif | yes | process / scheduling | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `spawn_request_abandon/1` | bif | yes | process / scheduling | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `split_binary/2` | bif | yes | binary / bitstring | no | optimizer-pure | ? | ? | callable-only | — |
| `erlang` | `start_timer/3` | bif | yes | message / timer | no | schedules a timeout tuple to a local PID or name | badarg for negative or non-integer delay or invalid destination | clock / scheduler | callable-only | — |
| `erlang` | `start_timer/4` | bif | yes | message / timer | no | schedules a relative or absolute timeout tuple to a local PID or name | badarg for invalid arguments or options | clock / scheduler | callable-only | — |
| `erlang` | `statistics/1` | bif | yes | runtime system | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `subtract/2` | bif | yes | list / tuple | no | ? | badarg for improper or non-list operands | ? | callable-only | — |
| `erlang` | `system_flag/2` | bif | yes | runtime system | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `system_info/1` | bif | yes | runtime system | no | ? | ? | ? | callable-only | — |
| `erlang` | `system_profile/0` | bif | yes | runtime system | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `system_profile/2` | bif | yes | runtime system | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `system_time/0` | bif | yes | clock / calendar | no | ? | ? | clock / scheduler | callable-only | — |
| `erlang` | `system_time/1` | bif | yes | clock / calendar | no | ? | ? | clock / scheduler | callable-only | — |
| `erlang` | `term_to_binary/1` | bif | yes | conversion / encoding | no | ? | optimizer-safe | ? | callable-only | — |
| `erlang` | `term_to_binary/2` | bif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `term_to_iovec/1` | bif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `term_to_iovec/2` | bif | yes | conversion / encoding | no | ? | ? | ? | callable-only | — |
| `erlang` | `throw/1` | bif | yes | exception / signal | no | ? | always-raises | ? | callable-only | — |
| `erlang` | `time/0` | bif | yes | clock / calendar | no | ? | optimizer-safe | clock / scheduler | callable-only | — |
| `erlang` | `time_offset/0` | bif | yes | clock / calendar | no | ? | ? | clock / scheduler | callable-only | — |
| `erlang` | `time_offset/1` | bif | yes | clock / calendar | no | ? | ? | clock / scheduler | callable-only | — |
| `erlang` | `timestamp/0` | bif | yes | clock / calendar | no | ? | ? | clock / scheduler | callable-only | — |
| `erlang` | `tl/1` | ubif | yes | list / tuple | BIF | optimizer-pure | badarg for empty or non-cons input | ? | instruction-and-callable | — |
| `erlang` | `trace_delivered/1` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `trace_info/2` | bif | yes | ? | no | ? | ? | ? | not implemented | possible extension |
| `erlang` | `trunc/1` | ubif | yes | number | BIF | optimizer-pure | badarg for non-number input | ? | instruction-and-callable | — |
| `erlang` | `tuple_size/1` | ubif | yes | tuple | BIF | optimizer-pure | badarg for non-tuple | ? | instruction-and-callable | — |
| `erlang` | `tuple_to_list/1` | bif | yes | list / tuple | no | optimizer-pure | badarg for non-tuple input | ? | callable-only | — |
| `erlang` | `unalias/1` | bif | yes | signal / monitor | no | ? | ? | ? | callable-only | — |
| `erlang` | `unique_integer/0` | bif | yes | identity / uniqueness | no | ? | ? | ? | callable-only | — |
| `erlang` | `unique_integer/1` | bif | yes | identity / uniqueness | no | ? | ? | ? | callable-only | — |
| `erlang` | `universaltime/0` | bif | yes | clock / calendar | no | ? | ? | clock / scheduler | callable-only | — |
| `erlang` | `universaltime_to_localtime/1` | bif | yes | clock / calendar | no | ? | ? | ? | callable-only | — |
| `erlang` | `universaltime_to_posixtime/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erlang` | `unlink/1` | bif | yes | signal / monitor | no | ? | ? | ? | callable-only | — |
| `erlang` | `unregister/1` | bif | yes | process registry | no | removes a local process name | badarg for unregistered or non-atom name | process runtime | callable-only | — |
| `erlang` | `whereis/1` | bif | yes | process registry | no | looks up a local process name | badarg for non-atom name | process runtime | callable-only | — |
| `erlang` | `xor/2` | ubif | yes | boolean | operator | optimizer-pure | badarg for non-boolean input | ? | instruction-and-callable | — |
| `erlang` | `yield/0` | runtime | yes | process / scheduling | no | ? | ? | ? | callable-only | — |
| `error_logger` | `warning_map/0` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_debug` | `breakpoint/2` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `copy_shared/2` | bif | yes | runtime debugging | no | ? | ? | ? | callable-only | — |
| `erts_debug` | `dirty/3` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `dirty_cpu/2` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `dirty_io/2` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `disassemble/1` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `dist_ext_to_term/2` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `flat_size/1` | bif | yes | runtime debugging | no | ? | ? | ? | callable-only | — |
| `erts_debug` | `get_internal_state/1` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `instructions/0` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `interpreter_size/0` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `lcnt_clear/0` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `lcnt_collect/0` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `lcnt_control/1` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `lcnt_control/2` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `map_info/1` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `same/2` | bif | yes | runtime debugging | no | ? | ? | ? | callable-only | — |
| `erts_debug` | `set_internal_state/2` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `size_shared/1` | bif | yes | runtime debugging | no | ? | ? | ? | not implemented | not applicable |
| `erts_debug` | `unaligned_bitstring/2` | bif | yes | runtime debugging | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `abort_pending_connection/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `atomics_new/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `beamfile_chunk/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `beamfile_module_md5/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `binary_to_integer/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `check_dirty_process_code/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `check_process_code/1` | hbif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `cmp_term/4` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `counters_add/3` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `counters_get/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `counters_info/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `counters_new/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `counters_put/3` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `create_dist_channel/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `dirty_process_handle_signals/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `dist_spawn_request/4` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `erase_persistent_terms/0` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `ets_lookup_binary_info/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `ets_raw_first/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `ets_raw_next/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `ets_super_user/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `garbage_collect/1` | hbif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `gather_alloc_histograms/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `gather_carrier_info/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `get_creation/0` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `get_dflags/0` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `group_leader/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `group_leader/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `is_process_alive/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `is_process_executing_dirty/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `is_system_process/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `list_to_integer/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `map_hashmap_children/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `map_next/3` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `map_to_tuple_keys/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `new_connection/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `no_aux_work_threads/0` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `notify_breakpoint_hit/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `open_port/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `perf_counter_unit/0` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `port_call/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `port_close/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `port_command/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `port_connect/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `port_control/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `port_info/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `port_info/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `prepare_loading/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `process_display/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `process_flag/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `processes_next/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `purge_module/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `request_system_task/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `request_system_task/4` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `scheduler_wall_time/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `spawn_request/4` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `spawn_system_process/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `suspend_process/2` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `system_check/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `system_monitor/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `system_monitor/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `term_to_string/2` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `term_type/1` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `time_unit/0` | bif | yes | ? | no | ? | ? | ? | callable-only | — |
| `erts_internal` | `trace/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `trace/4` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `trace_info/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `trace_pattern/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `trace_pattern/4` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `trace_session_create/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_internal` | `trace_session_destroy/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_literal_area_collector` | `release_area_switch/0` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_literal_area_collector` | `send_copy_request/3` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_trace_cleaner` | `check/0` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `erts_trace_cleaner` | `send_trace_clean_signal/1` | bif | yes | ? | no | ? | ? | ? | not implemented | not applicable |
| `ets` | `delete/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `delete/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `delete_object/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `first/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `first_lookup/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `give_away/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `info/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `info/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `insert/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `insert_new/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `internal_delete_all/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `internal_request_all/0` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `internal_select_delete/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `is_compiled_ms/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `last/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `last_lookup/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `lookup/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `lookup_element/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `lookup_element/4` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `match/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `match/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `match/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `match_object/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `match_object/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `match_object/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `match_spec_compile/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `match_spec_run_r/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `member/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `new/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `next/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `next_lookup/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `prev/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `prev_lookup/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `rename/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `safe_fixtable/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `select/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `select/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `select/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `select_count/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `select_replace/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `select_reverse/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `select_reverse/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `select_reverse/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `setopts/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `slot/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `take/2` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `update_counter/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `update_counter/4` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `update_element/3` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `update_element/4` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `ets` | `whereis/1` | bif | yes | shared term table | no | ? | ? | ? | callable-only | — |
| `file` | `native_name_encoding/0` | bif | yes | file / OS | no | ? | ? | OS / host | callable-only | — |
| `io` | `printable_range/0` | bif | yes | I/O | no | ? | ? | OS / host | callable-only | — |
| `lists` | `keyfind/3` | bif | yes | list | no | ? | badarg for invalid position or improper list | replaces the lists.beam stub | callable-only | — |
| `lists` | `keymember/3` | bif | yes | list | no | ? | badarg for invalid position or improper list | replaces the lists.beam stub | callable-only | — |
| `lists` | `keysearch/3` | bif | yes | list | no | ? | badarg for invalid position or improper list | replaces the lists.beam stub | callable-only | — |
| `lists` | `member/2` | bif | yes | list | no | ? | badarg for improper list before a match | replaces the lists.beam stub | callable-only | — |
| `lists` | `reverse/2` | bif | yes | list | no | ? | badarg for improper or non-list first argument | replaces the lists.beam stub | callable-only | — |
| `maps` | `find/2` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `from_keys/2` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `from_list/1` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `get/2` | bif | yes | map | no | optimizer-pure | {badkey,Key} if absent; {badmap,Map} for non-map | ? | callable-only | — |
| `maps` | `is_key/2` | bif | yes | map | no | optimizer-pure | {badmap,Map} for non-map | ? | callable-only | — |
| `maps` | `keys/1` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `merge/2` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `put/3` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `remove/2` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `take/2` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `update/3` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `maps` | `values/1` | bif | yes | map | no | ? | ? | ? | callable-only | — |
| `math` | `acos/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `acosh/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `asin/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `asinh/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `atan/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `atan2/2` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `atanh/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `ceil/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `cos/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `cosh/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `erf/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `erfc/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `exp/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `floor/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `fmod/2` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `log/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `log10/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `log2/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `pow/2` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `sin/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `sinh/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `sqrt/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `tan/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `math` | `tanh/1` | bif | yes | number | no | optimizer-pure | ? | ? | callable-only | — |
| `net_kernel` | `dflag_unicode_io/1` | bif | yes | distribution | no | ? | ? | OS / host | not implemented | possible extension |
| `os` | `env/0` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `os` | `getenv/1` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `os` | `getpid/0` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `os` | `perf_counter/0` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `os` | `putenv/2` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `os` | `set_signal/2` | bif | yes | OS / clock | no | ? | ? | OS / host | not implemented | possible extension |
| `os` | `system_time/0` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `os` | `system_time/1` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `os` | `timestamp/0` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `os` | `unsetenv/1` | bif | yes | OS / clock | no | ? | ? | OS / host | callable-only | — |
| `persistent_term` | `erase/1` | bif | yes | shared persistent state | no | ? | ? | ? | callable-only | — |
| `persistent_term` | `get/0` | bif | yes | shared persistent state | no | ? | ? | ? | callable-only | — |
| `persistent_term` | `get/1` | bif | yes | shared persistent state | no | ? | ? | ? | callable-only | — |
| `persistent_term` | `get/2` | bif | yes | shared persistent state | no | ? | ? | ? | callable-only | — |
| `persistent_term` | `info/0` | bif | yes | shared persistent state | no | ? | ? | ? | callable-only | — |
| `persistent_term` | `put/2` | bif | yes | shared persistent state | no | ? | ? | ? | callable-only | — |
| `persistent_term` | `put_new/2` | bif | yes | shared persistent state | no | ? | ? | ? | callable-only | — |
| `prim_file` | `internal_name2native/1` | bif | yes | file / OS | no | ? | ? | OS / host | not implemented | possible extension |
| `prim_file` | `internal_native2name/1` | bif | yes | file / OS | no | ? | ? | OS / host | not implemented | possible extension |
| `prim_file` | `internal_normalize_utf8/1` | bif | yes | file / OS | no | ? | ? | OS / host | not implemented | possible extension |
| `prim_file` | `is_translatable/1` | bif | yes | file / OS | no | ? | ? | OS / host | not implemented | possible extension |
| `re` | `compile/1` | bif | yes | regular expression | no | ? | ? | ? | not implemented | possible extension |
| `re` | `compile/2` | bif | yes | regular expression | no | ? | ? | ? | not implemented | possible extension |
| `re` | `import/1` | bif | yes | regular expression | no | ? | ? | ? | not implemented | possible extension |
| `re` | `inspect/2` | bif | yes | regular expression | no | ? | ? | ? | not implemented | possible extension |
| `re` | `internal_run/4` | bif | yes | regular expression | no | ? | ? | ? | not implemented | possible extension |
| `re` | `run/2` | bif | yes | regular expression | no | ? | ? | ? | not implemented | possible extension |
| `re` | `run/3` | bif | yes | regular expression | no | ? | ? | ? | not implemented | possible extension |
| `re` | `version/0` | bif | yes | regular expression | no | ? | ? | ? | not implemented | possible extension |
| `records` | `create/4` | bif | yes | native record | no | ? | ? | ? | not implemented | possible extension |
| `records` | `get/2` | bif | yes | native record | no | ? | ? | ? | not implemented | possible extension |
| `records` | `get_definition/2` | bif | yes | native record | no | ? | ? | ? | not implemented | possible extension |
| `records` | `get_field_names/1` | bif | yes | native record | no | ? | ? | ? | not implemented | possible extension |
| `records` | `get_module/1` | bif | yes | native record | no | ? | ? | ? | not implemented | possible extension |
| `records` | `get_name/1` | bif | yes | native record | no | ? | ? | ? | not implemented | possible extension |
| `records` | `is_exported/1` | bif | yes | native record | no | ? | ? | ? | not implemented | possible extension |
| `records` | `update/4` | bif | yes | native record | no | ? | ? | ? | not implemented | possible extension |
| `string` | `list_to_float/1` | bif | yes | text | no | ? | ? | ? | callable-only | — |
| `unicode` | `bin_is_7bit/1` | bif | yes | text / encoding | no | ? | ? | ? | callable-only | — |
| `unicode` | `characters_to_binary/2` | bif | yes | text / encoding | no | ? | ? | ? | callable-only | — |
| `unicode` | `characters_to_list/2` | bif | yes | text / encoding | no | ? | ? | ? | callable-only | — |
