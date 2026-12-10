import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import v8 from 'node:v8';
import {Runtime} from '../runtime/beam2js.mjs';

const root = resolve(import.meta.dirname, '..');
const build = resolve(root, '_build/perf');
const profiles = join(build, 'profiles');
const defaults = {
  arithmetic: 50000,
  recursive: 24,
  list: 10000,
  tuple: 50000,
  map: 10000,
  map_growth: 1000,
  map_growth_ascending: 1000,
  binary: 8192,
  matching: 50000,
  process: 500,
  link: 500,
  monitor: 500,
  selective_receive: 1000,
};
const cases = Object.keys(defaults);
const options = {};
for (let index = 2; index < process.argv.length; index++) {
  const item = process.argv[index];
  if (!item.startsWith('--')) throw new Error(`unexpected argument: ${item}`);
  const key = item.slice(2);
  if (['beam-only', 'snapshot', 'no-final-gc', 'process-sweep'].includes(key)) options[key] = true;
  else {
    const value = process.argv[++index];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`missing value for ${item}`);
    }
    options[key] = value;
  }
}
const selected = options.case ?? 'all';
const names = selected === 'all' ? cases : [selected];
if (names.some(name => !cases.includes(name))) throw new Error(`unknown case: ${selected}`);
if (options['process-sweep'] && !names.includes('process')) {
  throw new Error('--process-sweep requires --case process or --case all');
}
const integerOption = (name, fallback, minimum) => {
  const value = Number(options[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`--${name} must be a safe integer >= ${minimum}`);
  }
  return value;
};
const warmup = integerOption('warmup', 5, 0);
const iterations = integerOption('iterations', 20, 1);
const executable = process.execPath;

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = p => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  return {
    median_ms: percentile(0.5),
    p95_ms: percentile(0.95),
    min_ms: sorted[0],
    max_ms: sorted.at(-1),
  };
}

function memory() {
  const usage = process.memoryUsage();
  const heap = v8.getHeapStatistics();
  return {
    rss_bytes: usage.rss,
    heap_used_bytes: usage.heapUsed,
    heap_total_bytes: usage.heapTotal,
    external_bytes: usage.external,
    heap_limit_bytes: heap.heap_size_limit,
  };
}

function nativeSamples(name, size) {
  const expression = `
    [NameText, SizeText, WarmText, IterText] = init:get_plain_arguments(),
    Name = list_to_atom(NameText),
    Size = list_to_integer(SizeText),
    Warm = list_to_integer(WarmText),
    Iter = list_to_integer(IterText),
    [_ = perf_workloads:run(Name, Size) || _ <- lists:seq(1, Warm)],
    [begin
       {Micros, Result} = timer:tc(perf_workloads, run, [Name, Size]),
       io:format("~B,~B~n", [Micros, Result])
     end || _ <- lists:seq(1, Iter)],
    halt().`;
  const output = execFileSync('erl', [
    '-pa', build, '-noshell', '-eval', expression, '-extra',
    name, String(size), String(warmup), String(iterations),
  ], {cwd: root, encoding: 'utf8', timeout: 300000});
  return output.trim().split('\n').filter(Boolean).map(line => {
    const [micros, result] = line.split(',').map(Number);
    return {duration_ms: micros / 1000, result: String(result)};
  });
}

assert.ok(existsSync(join(build, 'perf_workloads.mjs')),
  'run node bench/build.mjs before running benchmarks');
mkdirSync(profiles, {recursive: true});
const runtime = new Runtime({
  reductionLimit: 1000,
  moduleBaseURL: pathToFileURL(`${build}/`).href,
});
const loadTimes = {};
for (const name of ['lists', 'maps', 'perf_workloads']) {
  const start = performance.now();
  await runtime.loadModule(name);
  loadTimes[name] = performance.now() - start;
}
if (globalThis.gc) globalThis.gc();
const memoryBefore = memory();
if (options.snapshot) {
  v8.writeHeapSnapshot(join(profiles, `${names[0]}-before.heapsnapshot`));
}

const reports = [];
for (const name of names) {
  const size = integerOption('size', defaults[name], 1);
  const execute = () => ['process', 'link', 'monitor', 'selective_receive'].includes(name)
    ? runtime.invokeAsync('perf_workloads', 'run', [runtime.atom(name), BigInt(size)])
    : Promise.resolve(runtime.invoke('perf_workloads', 'run', [runtime.atom(name), BigInt(size)]));
  for (let i = 0; i < warmup; i++) await execute();

  const durations = [];
  let expected;
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    const result = await execute();
    const duration = performance.now() - start;
    const rendered = String(result);
    if (expected === undefined) expected = rendered;
    else assert.equal(rendered, expected, `${name} produced inconsistent results`);
    durations.push(duration);
  }

  const report = {
    case: name,
    input_size: size,
    warmup_runs: warmup,
    iterations,
    result: expected,
    beam2js: stats(durations),
    calls_per_second: 1000 / stats(durations).median_ms,
  };
  if (!options['beam-only']) {
    const native = nativeSamples(name, size);
    assert.equal(native[0].result, expected, `${name}: native OTP result differs`);
    assert.ok(native.every(sample => sample.result === expected), `${name}: native OTP results vary`);
    report.native_otp = stats(native.map(sample => sample.duration_ms));
  }
  reports.push(report);
}

const memoryAfterWorkload = memory();
if (globalThis.gc && !options['no-final-gc']) globalThis.gc();
const memoryAfterGc = globalThis.gc && !options['no-final-gc'] ? memory() : null;
let processSweep;
if (options['process-sweep']) {
  const sweepStart = performance.now();
  const livePids = runtime.invoke('erlang', 'processes', []);
  const durationMs = performance.now() - sweepStart;
  let liveCount = 0;
  for (let cursor = livePids; runtime.isType('is_nonempty_list', cursor); cursor = runtime.listTail(cursor)) {
    liveCount++;
  }
  await new Promise(resolve => setImmediate(resolve));
  if (globalThis.gc) {
    globalThis.gc();
    globalThis.gc();
  }
  processSweep = {live_process_count: liveCount, duration_ms: durationMs, memory_after_gc: memory()};
}
if (options.snapshot) {
  if (globalThis.gc) globalThis.gc();
  v8.writeHeapSnapshot(join(profiles, `${names[0]}-after.heapsnapshot`));
}
const result = {
  node: process.version,
  otp_reference: options['beam-only'] ? 'not run' : 'OTP via erl',
  load_ms: loadTimes,
  memory_before: memoryBefore,
  memory_after_workload: memoryAfterWorkload,
  memory_after_gc: memoryAfterGc,
  process_sweep: processSweep,
  gc_available: Boolean(globalThis.gc),
  reports,
};
const output = JSON.stringify(result, null, 2);
if (options.output) writeFileSync(resolve(options.output), `${output}\n`);
console.log(output);
