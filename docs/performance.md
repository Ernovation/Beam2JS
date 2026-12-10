# Beam2JS performance baseline

**Measured 2026-12-10.** This report includes the original baseline and follow-up measurements for two retained runtime optimizations. The isolated benchmark harness is in [`bench/`](../bench/); generated measurements and profiles are under the ignored `_build/perf/` directory.

## Summary

- The largest measured runtime cost was map mutation: `Runtime.mapPut` accounted for 75.5% of Node CPU samples in the fixed-size map workload and 88.3% in map growth. A pre-sized insertion path reduced 2,000-key growth time by 71–75%, depending on insertion order.
- General BEAM instruction execution and arithmetic helpers are substantial costs across compute workloads. Avoiding temporary operation arrays in `guardArithmetic` improved arithmetic, recursion, and matching by 8.6–14.7%. Node and OTP results are not directly comparable VM implementations, but the measured microbenchmarks show a large gap.
- Map and process workloads allocate heavily. One map run series allocated about 632 MB and triggered 156 young-generation collections. Process churn exposed a separate retained PID-index cost: a `processes/0` sweep reclaimed about 2.2 MB after 15,000 spawned workers.
- The compiler itself is relatively quick inside an existing Erlang VM. Starting the compiler CLI dominates small one-off compilations: a cold CLI invocation took about 352 ms versus 0.23 ms for `compile_binary/1` on a tiny module.
- Replacing per-call arithmetic operation arrays with direct checks reduced arithmetic, recursion, and matching medians by 8.6–14.7%. V8 still optimized generated code and recorded deoptimizations for insufficient call feedback and wrong object maps; those deoptimizations were not changed by this optimization.

## Method and reproducibility

Environment: Linux x86_64, Node 20.19.2, Erlang/OTP 29.1.3 (ERTS 17.1.2), rebar3 3.27.0, and Chromium 140.0.7339.186. The environment exposed 72 logical CPUs; runs were not CPU-pinned, so results should be treated as local baselines rather than portable service-level numbers.

The Erlang source in [`bench/perf_workloads.erl`](../bench/perf_workloads.erl) is compiled once to BEAM and JavaScript. Runtime cases use 10 warmups and 20 measured invocations; native OTP runs the same BEAM functions with the same warmup/sample counts. The harness asserts that every result matches. The runtime timer excludes compilation and initial module loading. Native OTP timings exclude VM startup but include each function invocation.

```sh
rebar3 build
node bench/build.mjs
node --expose-gc bench/run.mjs --case all --warmup 10 --iterations 20 \
  --output _build/perf/runtime-results.json
node bench/compiler.mjs 5
```

`bench/run.mjs` covers arithmetic, recursive Fibonacci, lists, tuples, fixed-size maps, maps growing by descending and ascending key insertion, binary construction/matching, pattern matching, spawn/send/receive, links, monitors, and selective receive. For process-cache retention:

```sh
node --expose-gc bench/run.mjs --case process --beam-only \
  --warmup 10 --iterations 20 --size 500 --process-sweep
```

V8 CPU, heap, GC, and optimization traces were collected separately from unprofiled baselines:

```sh
node --cpu-prof --cpu-prof-interval=1000 \
  --cpu-prof-dir=_build/perf/profiles --cpu-prof-name=cpu-map-growth.cpuprofile \
  bench/run.mjs --case map_growth --beam-only --warmup 5 --iterations 10 --size 2000
node --expose-gc --heap-prof --heap-prof-interval=16384 \
  --heap-prof-dir=_build/perf/profiles --heap-prof-name=node-map.heapprofile \
  bench/run.mjs --case map --beam-only --warmup 10 --iterations 20 --size 10000 --snapshot
node --trace-gc --trace-gc-nvp bench/run.mjs --case map --beam-only \
  --warmup 10 --iterations 20 --size 10000
node --trace-opt --trace-deopt bench/run.mjs --case arithmetic --beam-only \
  --warmup 20 --iterations 20 --size 50000
node bench/browser.mjs --case arithmetic --size 50000 --kind cpu
node bench/browser.mjs --case map --size 10000 --kind heap
```

The compiler harness times `beam2js:compile_binary/1` after reading each BEAM file into memory, and separately times cold CLI invocations. Erlang `eprof` attributes compiler CPU time. Node `--cpu-prof` profiles include process startup and warmup; workload-dominant profiles are most useful for attribution. V8 heap profiles are sampled allocation data, not exact byte totals. GC traces provide the stronger measure of transient allocation churn. Heap snapshots are used to inspect retention after explicit GC.

The main runtime measurements are in [`runtime-results.json`](../_build/perf/runtime-results.json), compiler measurements in [`compiler-results.json`](../_build/perf/compiler-results.json), and raw profiles/logs in [`profiles/`](../_build/perf/profiles). The benchmark harness builds only under `_build/perf`; no production scripts or dependencies were changed.

## Runtime baseline before optimization

Each cell is median milliseconds per invocation before the optimizations. “OTP” is the same workload executing natively under OTP 29.1.3. These are microbenchmarks, not end-to-end application timings.

| Workload | Input | Beam2JS | OTP | Beam2JS / OTP |
|---|---:|---:|---:|---:|
| Arithmetic loop | 50,000 iterations | 23.733 | 0.161 | 147x |
| Recursive Fibonacci | 24 | 99.286 | 0.601 | 165x |
| `lists:seq/reverse/sum` | 10,000 elements | 11.983 | 0.155 | 77x |
| Tuple updates and reads | 50,000 updates | 82.509 | 1.833 | 45x |
| Fixed-size map updates | 10,000 updates, 64 keys | 46.311 | 1.793 | 26x |
| Growing map | 1,000 unique keys | 28.210 | 0.143 | 197x |
| Binary construction and scan | 8,192 bytes | 15.158 | 0.160 | 95x |
| Pattern matching | 50,000 cases | 50.678 | 0.490 | 103x |
| Spawn, send, receive, terminate | 500 workers | 3.744 | 1.924 | 1.9x |
| Spawn linked workers | 500 workers | 4.510 | 1.128 | 4.0x |
| Spawn monitored workers | 500 workers | 5.510 | 1.119 | 4.9x |
| Selective receive | 1,000 queued messages | 2.508 | 0.293 | 8.6x |

The original descending-key map-growth workload measured 100 entries at 1.05 ms, 500 at 7.55 ms, 1,000 at 27.72 ms, and 2,000 at 107.13 ms. The corresponding OTP medians were 0.025, 0.110, 0.207, and 0.444 ms. This inserts each new key near the front of the sorted entry array and stresses the previously measured insertion path.

The separate scale runs measured spawn/send/receive at 500, 2,000, and 5,000 workers: Beam2JS medians were 6.42, 16.86, and 44.05 ms; OTP was 1.26, 6.64, and 20.11 ms. Selective receive at 1,000, 5,000, and 10,000 messages took 2.10, 3.27, and 6.81 ms in Beam2JS versus 0.56, 1.08, and 2.51 ms in OTP. Those scale runs used five warmups and ten samples, so use them for scaling shape rather than exact comparison with the table.

### Compiler and module loading

`compile_binary/1` medians (five samples, excluding BEAM read and output write):

| Module | BEAM bytes | Generated JS bytes | Median ms |
|---|---:|---:|---:|
| `slice_helper` | 636 | 6,224 | 0.234 |
| `arithmetic_body` | 3,856 | 71,160 | 3.975 |
| `compound_maps` | 1,676 | 22,508 | 1.036 |
| `lists_cases` | 16,332 | 182,671 | 12.510 |
| `binary_cases` | 12,932 | 171,848 | 14.936 |
| Sudoku example | 2,800 | 54,390 | 3.762 |
| OTP `lists` module | 124,148 | 770,781 | 66.212 |

Cold CLI startup plus compilation of Sudoku took 345–377 ms (median 352 ms). Separate fresh-VM RSS measurements ranged from 91–93 MiB for Sudoku/small fixtures to 107 MiB for OTP `lists`. `rebar3 examples`, which builds the example set, took 5.18–5.50 seconds across three runs (median 5.34 seconds).

On one `Runtime`, the first `loadModule('lists')` took 32.12 ms and `loadModule('maps')` took 6.29 ms; repeated calls after loading had medians below 0.0013 ms. Existing loaded-module caching is therefore already effective for repeated loads in one runtime.

The `eprof` run on OTP `lists` took 376 ms under instrumentation, versus 66 ms uninstrumented. The profile attributed the largest self-time shares to compiler emission: an `instruction_code/2` list-comprehension frame used 8.66% (32.5 ms), `instruction_code/2` used 3.60% (13.5 ms), and string/literal emission were smaller contributors. Treat the absolute eprof times as instrumented; use them to rank functions, not as the baseline.

## CPU, JIT, and memory findings

The original V8 profiles are in `_build/perf/profiles/`. Representative self-time samples before the changes:

| Workload | Leading sampled functions |
|---|---|
| Arithmetic | `#runFrames` 28.2%, `guardArithmetic` 24.0%, generated `run` 18.4% |
| Recursive Fibonacci | `#runFrames` 49.3%, generated `run` 16.6%, `guardArithmetic` 14.5% |
| Lists | GC 20.5%, `#runFrames` 15.7%; bundled `lists` functions each about 6% |
| Tuple updates | `#runFrames` 30.0%, generated `run` 13.5%, arithmetic helper 12.7% |
| Fixed-size map | `mapPut` 75.5% |
| Growing map | `mapPut` 88.3% |
| Binary | `#runFrames` 17.6%, `bsCreate` 9.4%, GC 8.7% |
| Pattern matching | generated `run` 25.0%, arithmetic helper 18.8%, `#runFrames` 17.6% |
| Spawn workload | GC 18.7%, `#runFrames` 10.3%, `#newProcess` 8.6%; `#runScheduled` was 46.6% inclusive |

Chromium profiles corroborated the hot map path: `mapPut` was its leading map-workload CPU frame (about 63% self). The browser arithmetic profile also showed `#runProcessSlice`, generated `run`, and `guardArithmetic` as leading frames. Browser workload measurements were collected under the CDP profiler and are not used as Node-vs-browser speed comparisons.

With `--trace-opt --trace-deopt`, V8 completed 20 optimization events and recorded 6 deoptimizations in the arithmetic run. The generated `run` deoptimized for insufficient type feedback; `#runFrames`, `read`, and `args` deoptimized for wrong maps. V8 subsequently optimized hot functions again. This shows generated functions are JIT-compilable, but some shared runtime call sites have unstable feedback.

GC traces covered 30 runs (10 warmups plus 20 measured):

| Workload | Young-generation collections | V8 allocated bytes | Reclaimed bytes | Summed pause |
|---|---:|---:|---:|---:|
| Fixed-size map, 10,000 updates/run | 156 | 632 MB | 624 MB | 22.1 ms |
| Spawn 500 workers/run | 19 | 158 MB | 113 MB | 55.3 ms |

For the map case, Node heap used was 6.66 MB before the workload, 8.85 MB after it, and 6.95 MB after explicit GC. The heap snapshots did not show comparable retained Erlang map growth; the strong signal is transient map-update allocation.

For process churn, heap used was 6.68 MB before, 11.24 MB after GC, and 9.04 MB after a `processes/0` sweep. The sweep took 7.52 ms and found two live processes. The unswept heap snapshot after 15,000 worker spawns showed approximately 15,031 additional `WeakRef` objects and 15,066 additional `BigInt` identity keys. [`#newProcess/3`](../runtime/beam2js.mjs) inserts weak PID references into `#pidsById`; the `processes/0` operation deletes entries whose weak target has been collected. This is retained identity-index bookkeeping between sweeps, not evidence that the full process objects remain live.

The sampled Node heap profile for process churn also attributed allocations to `#newProcess`, `WeakRef`, and map/set operations. The map heap sample did not identify short-lived map updates well; GC traces and the CPU profile are more informative for that workload. RSS remained high after GC because V8 retained committed heap pages; use `heapUsed` and snapshots to assess retained objects rather than interpreting RSS alone as a leak.

## Optimizations retained after measurement

The changes were made independently and compared with 10 warmups/20 measured runs for arithmetic, recursion, matching, and fixed-size maps; map-growth cases used five warmups/ten measured runs. All timings below are per invocation.

| Change | Case | Before | After | Change |
|---|---|---:|---:|---:|
| Replace temporary `includes` arrays in `guardArithmetic` with direct operation checks | Arithmetic, 50,000 iterations | 23.949 ms | 20.436 ms | **14.7% faster** |
| Same arithmetic change | Fibonacci(24) | 99.933 ms | 91.332 ms | **8.6% faster** |
| Same arithmetic change | Matching, 50,000 cases | 45.329 ms | 40.666 ms | **10.3% faster** |
| Pre-size and copy map entries around an insertion instead of `slice` plus `splice` | Descending inserts, 1,000 keys | 29.633 ms | 7.996 ms | **73.0% faster** |
| Same map insertion change | Descending inserts, 2,000 keys | 107.639 ms | 30.853 ms | **71.3% faster** |
| Same map insertion change | Ascending inserts, 1,000 keys | 27.937 ms | 6.654 ms | **76.2% faster** |
| Same map insertion change | Ascending inserts, 2,000 keys | 107.104 ms | 26.297 ms | **75.4% faster** |
| Map insertion change (not on the update path) | Fixed 64-key map, 10,000 updates | 44.733 ms | 44.460 ms | **0.6% faster; within noise** |

The arithmetic profile’s `guardArithmetic` self-time share fell from 24.0% to 11.7%; total arithmetic time also improved. The map-growth profile’s `mapPut` share fell from 88.3% to 66.9%, while map growth itself became substantially faster in both tested insertion orders. The fixed-size update path did not show a meaningful change; no improvement is claimed for it. The complete post-change run is in [`runtime-results-optimized.json`](../_build/perf/runtime-results-optimized.json); the focused arithmetic and map profiles are `cpu-arithmetic-optimized.cpuprofile` and `cpu-map-growth-optimized.cpuprofile` in the profiles directory.

These are the only production optimizations retained from this pass. The persistent-map redesign, PID-cache maintenance, scheduler changes, and broader term representation changes remain unimplemented because their correctness/performance tradeoffs need separate experiments. The map insertion change improves the measured insertion path but does not remove its O(n) copy per immutable update.

## Prioritized bottlenecks and verification

| Priority | Bottleneck | Measured impact | Recommendation to evaluate | Complexity and verification |
|---|---|---|---|---|
| 1 | **Map update copying.** `mapPut` clones and freezes the sorted entry array. | 75.5–88.3% of map CPU samples; 2,000 growing keys take 107 ms versus 0.444 ms on OTP. | Benchmark a representation that retains tiny flat maps but avoids copying the full sorted array for larger maps. Preserve exact-key semantics, ordering, and immutability. | High. Re-run fixed/growing map sizes and profiles; run map differential tests. |
| 2 | **BEAM execution and arithmetic dispatch.** `#runFrames`, generated `run`, and `guardArithmetic` dominate compute profiles. | `#runFrames` is 28–49% of compute CPU samples; arithmetic and recursion are 147x and 165x OTP on these inputs. | Investigate specializing common safe-integer operations and reducing generic dispatch work, retaining guarded fallbacks for BigInts, errors, reductions, and yields. | High. Verify arithmetic/guard/error cases and reductions; compare arithmetic, recursion, and matching baselines. |
| 3 | **PID identity-index retention under churn.** A `processes/0` sweep visits stale PID identities. | After 15,000 worker spawns, sweeping reduced post-GC heap by about 2.2 MB and took 7.5 ms. | Review whether stale entries can be pruned incrementally or at a bounded interval without breaking PID-term canonicalization. | Medium–high. Repeat churn with and without retained PID terms; test external PID decoding/equality and `processes/0`; compare heap and sweep latency. |
| 4 | **Process creation/scheduling and GC.** `#newProcess` and GC appear in spawn/link/monitor profiles. | Spawn/send/receive is 1.9x OTP at 500 workers and 2.2x at 5,000; 500-worker p95 is much noisier than arithmetic. | Measure initialization, ready-queue handling, and event-loop delay separately before changing scheduling. Any batching must preserve reduction limits, yields, and host-event-loop responsiveness. | Medium–high. Re-run process scale cases and CPU/GC profiles; retain scheduler fairness tests. |
| 5 | **List, tuple, and binary term work.** Lists show substantial GC samples; binary creation exposes `bsCreate`; tuple work spends time in dispatch and tuple helpers. | 45–103x OTP across these microbenchmarks; `bsCreate` is 9.4% of binary CPU samples. | Isolate allocation by term size and target measured constructors/builders rather than broad representation rewrites. | Medium–high. Compare size curves, heap/GC output, and existing list/map/binary/tuple differential tests. |
| 6 | **Cold compiler startup and emission.** Fresh CLI launch dominates small-module compilation; emission functions dominate the instrumented compiler profile. | About 352 ms per cold CLI run versus 0.23 ms inside the existing VM for a tiny module; OTP `lists` compiles in 66 ms inside the VM. | For repeated compilation, prefer an in-process API or persistent compiler over launching a fresh VM per module. Consider emitter caching only if repeated identical inputs occur in real builds. | Low–medium for caller-side batching; medium for compiler changes. Verify output bytes/behavior and measure `compile_binary/1`, cold CLI, and build time. |

## Validation and limitations

`rebar3 test execution maps lists binary` passed after the optimizations. The complete post-change benchmark suite also compared each workload against native OTP; all compared outputs matched. JavaScript syntax checks and `git diff --check` passed.

The workloads are intentionally focused and synthetic. Ratios against OTP describe this machine and these inputs, not an expected application-wide speedup. The shared host was not pinned, and process p95 timings vary with event-loop scheduling. Compiler eprof and profiler-on browser/Node timings have instrumentation overhead. Heap sampling is statistical; GC logs quantify transient churn, while snapshots show retained heap. Before implementing any recommendation, use representative application traces and require correctness/regression tests alongside the same benchmark inputs.
