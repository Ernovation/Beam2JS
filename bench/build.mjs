import {execFileSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, '_build/perf');
const compiler = resolve(root, '_build/default/bin/beam2js');
mkdirSync(output, {recursive: true});
execFileSync('erlc', ['-o', output, resolve(root, 'bench/perf_workloads.erl')], {
  cwd: root, stdio: 'inherit',
});
execFileSync(compiler, [
  join(output, 'perf_workloads.beam'),
  join(output, 'perf_workloads.mjs'),
], {cwd: root, stdio: 'inherit'});
console.log(`Built benchmark module in ${output}`);
