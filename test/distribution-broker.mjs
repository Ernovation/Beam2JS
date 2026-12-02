import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'beam2js-distribution-'));
try {
  execFileSync('erlc', ['-Werror', '-o', dir,
    'src/beam2js_dist_broker.erl', 'test/distribution_broker_cases.erl']);
  execFileSync('erl', ['-noshell', '-pa', dir, '-eval',
    'ok = distribution_broker_cases:run(), halt().'], {stdio: 'inherit'});
} finally {
  rmSync(dir, {recursive: true, force: true});
}
