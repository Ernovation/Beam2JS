import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const build = resolve(root, '_build/perf');
const inputs = join(build, 'compiler-inputs');
const profiles = join(build, 'profiles');
const compilerEbin = resolve(root, '_build/default/lib/beam2js/ebin');
const iterations = Number(process.argv[2] ?? 10);
if (!Number.isSafeInteger(iterations) || iterations < 1) {
  throw new Error('iterations must be a positive safe integer');
}
mkdirSync(inputs, {recursive: true});
mkdirSync(profiles, {recursive: true});

const sources = [
  'fixtures/slice_helper.erl',
  'fixtures/arithmetic_body.erl',
  'fixtures/compound_maps.erl',
  'fixtures/lists_cases.erl',
  'fixtures/binary_cases.erl',
  'examples/sudoku/sudoku.erl',
];
execFileSync('erlc', ['-o', inputs, ...sources.map(path => resolve(root, path))], {
  cwd: root, stdio: 'inherit',
});
const otpLists = execFileSync('erl', [
  '-noshell', '-eval', 'io:format("~s", [code:which(lists)]), halt().',
], {cwd: root, encoding: 'utf8'}).trim();
const beams = [
  ...sources.map(path => join(inputs, `${basename(path, '.erl')}.beam`)),
  otpLists,
];
const expression = `
  Paths = init:get_plain_arguments(),
  Iterations = ${iterations},
  lists:foreach(fun(Path) ->
    {ok, Binary} = file:read_file(Path),
    {ok, _} = beam2js:compile_binary(Binary),
    lists:foreach(fun(Trial) ->
      {Micros, {ok, Source}} = timer:tc(fun() -> beam2js:compile_binary(Binary) end),
      io:format("~s,~B,~B,~B~n",
        [filename:basename(Path), Trial, Micros, byte_size(Source)])
    end, lists:seq(1, Iterations))
  end, Paths),
  halt().`;
const samplesOutput = execFileSync('erl', [
  '-pa', compilerEbin, '-noshell', '-eval', expression, '-extra', ...beams,
], {cwd: root, encoding: 'utf8', timeout: 300000, maxBuffer: 8 * 1024 * 1024});
const samples = samplesOutput.trim().split('\n').filter(Boolean).map(line => {
  const [module, trial, micros, outputBytes] = line.split(',');
  return {module, trial: Number(trial), compile_ms: Number(micros) / 1000,
    output_bytes: Number(outputBytes)};
});
const grouped = new Map();
for (const sample of samples) {
  if (!grouped.has(sample.module)) grouped.set(sample.module, []);
  grouped.get(sample.module).push(sample);
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const summary = [...grouped].map(([module, rows]) => ({
  module,
  beam_bytes: readFileSync(beams.find(path => basename(path) === module)).length,
  generated_js_bytes: rows[0].output_bytes,
  compile_ms_median: median(rows.map(row => row.compile_ms)),
  compile_ms_min: Math.min(...rows.map(row => row.compile_ms)),
  compile_ms_max: Math.max(...rows.map(row => row.compile_ms)),
}));

const largest = beams.at(-1);
const profileExpression = `
  [Path] = init:get_plain_arguments(),
  {ok, Binary} = file:read_file(Path),
  {ok, _} = eprof:start(),
  profiling = eprof:start_profiling([self()]),
  {ok, _} = beam2js:compile_binary(Binary),
  eprof:stop_profiling(),
  eprof:analyze(total),
  eprof:stop(),
  halt().`;
const eprof = execFileSync('erl', [
  '-pa', compilerEbin, '-noshell', '-eval', profileExpression, '-extra', largest,
], {cwd: root, encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 * 1024});
writeFileSync(join(profiles, 'compiler-eprof.txt'), eprof);

const cliSamples = [];
const beam = beams[beams.length - 2];
for (let i = 0; i < 3; i++) {
  const start = performance.now();
  execFileSync(resolve(root, '_build/default/bin/beam2js'), [
    beam, join(build, `cli-${i}.mjs`),
  ], {cwd: root, stdio: 'ignore'});
  cliSamples.push(performance.now() - start);
}
const report = {
  iterations,
  compile_binary: summary,
  cli_startup_and_compile_ms: cliSamples,
  eprof_file: join(profiles, 'compiler-eprof.txt'),
};
console.log(JSON.stringify(report, null, 2));
writeFileSync(join(build, 'compiler-results.json'), `${JSON.stringify(report, null, 2)}\n`);
