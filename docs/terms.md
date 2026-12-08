# Erlang terms in Beam2JS

This document describes the term representations and behavior implemented by
the current runtime ABI (26). It is not a claim that every Erlang operation or
term type is supported. See the [README](../README.md#erlang-terms) for the
JavaScript API and the [BIF inventory](bifs-otp-29.1.3.md) for tested
operation forms.

## Representations

| Erlang term | Runtime representation and boundary |
| --- | --- |
| Integer | JavaScript `bigint`; the runtime limit is 1,048,512 bits. |
| Atom | `Symbol.for(name)`; create atoms with `runtime.atom(name)`. |
| Float | Tagged finite JavaScript number; construct with `runtime.float(number)` and inspect with `runtime.floatValue(term)`. Signed zero is preserved. |
| Empty list and cons | Runtime-tagged values; use `runtime.nil()` and `runtime.cons(head, tail)`. Improper lists are representable. |
| Tuple | Runtime-tagged value built with `runtime.tuple(elements)`; inspect with `tupleSize` and one-based `tupleElement`. |
| Map | Runtime-tagged exact-key map; use `runtime.map(entries)` and the map accessors. |
| Binary/bitstring | Copied bytes plus explicit bit length; use `runtime.bitstring(bytes, bitLength)`. |
| Fun | Runtime-tagged exported fun or local closure; invocation goes through Erlang call resolution. |
| PID/reference | Opaque runtime terms with local identity; Beam2JS distribution carries node identity. |
| Host handle | Runtime-owned wrapper around a host object or function; unwrap only with its creating runtime's `hostValue`. |

These are internal tagged values, not public JavaScript classes. Some
constructors copy input arrays and freeze outer wrappers, but nested payloads
are not a private storage boundary. Treat all Erlang terms as immutable and
use runtime constructors/accessors rather than constructing or mutating tagged
arrays. Opaque host handles can refer to mutable host objects and do not provide
process isolation.

JavaScript numbers are not automatically Erlang terms. Use `bigint` for
integers and `runtime.float(number)` for finite floats; a boolean is not an
Erlang boolean until represented by the atoms `true` or `false`. JavaScript
strings and objects require explicit conversion or a host adapter.

## Supported semantics

- Integer and float arithmetic, numeric and exact comparisons, Erlang term
  ordering, selected type tests, lists, tuples, maps and bitstrings are
  implemented in tested instruction and BIF subsets.
- Map keys use exact term equality and OTP-compatible key ordering for the
  supported terms. Map updates return new values. The supported `maps` APIs
  and map instruction forms are described by their tests and inventory.
- Binary and bitstring values preserve bit length. `runtime.bitstring` copies
  bytes, requires exactly the byte count for the supplied bit length, and clears
  unused low bits in the last byte. `bitstringBytes` returns a copy. Many
  construction, matching, slicing and conversion paths are tested. The opcode
  ledger lists remaining instruction gaps.
- Local PIDs, references, closures and exported funs support selected identity,
  comparison, call, message, link and monitor operations. Beam2JS distribution
  transports PID/reference identity using its own encoding. Standard ETF does
  not serialize those runtime identities as ordinary OTP PIDs or references.

The host helpers `tupleElement`, `listHead`, `listTail`, `bitstringSize`,
`bitstringBytes` and the map accessors are runtime APIs, not Erlang BIF
dispatch. Erlang instructions and BIFs translate their own one-based and
zero-based operands at the compiler/runtime boundary.

## Limits and unsupported terms

The integer limit is below OTP's maximum integer size. Distribution frames and
terms also have configured size limits. Other host and OTP resource behavior
is not generally reproduced, and operations such as long list traversals,
comparisons, conversions and binary copies can run synchronously and block
the JavaScript event loop.

Ports and OTP 29 native records are not implemented. Standard ETF handling is
limited to the supported term set and options; it is not a substitute for
validated arbitrary-term transfer. General cross-runtime conversion,
worker transfer and arbitrary host object conversion are unsupported. The
compiler's untrusted-BEAM warning remains in effect.

## OTP references

The compatibility tests target OTP 29.1.3. Upstream documentation and source
used for comparison:

- [OTP 29.1.3 data types](https://github.com/erlang/otp/blob/OTP-29.1.3/system/doc/reference_manual/data_types.md)
- [OTP 29.1.3 term comparisons](https://github.com/erlang/otp/blob/OTP-29.1.3/system/doc/reference_manual/expressions.md#term-comparisons)
- [OTP 29.1.3 native records](https://github.com/erlang/otp/blob/OTP-29.1.3/system/doc/reference_manual/ref_man_native_records.md)
- [OTP 29.1.3 external term format](https://github.com/erlang/otp/blob/OTP-29.1.3/erts/doc/guides/erl_ext_dist.md)
