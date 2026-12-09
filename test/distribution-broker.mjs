import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'beam2js-distribution-'));
try {
  execFileSync('erlc', ['-Werror', '-o', dir, 'src/beam2js_dist_ws_plugin.erl']);
  execFileSync('erlc', ['-Werror', '-pa', dir, '-o', dir,
    'src/beam2js_etf.erl', 'src/beam2js_dist_broker.erl',
    'examples/distribution/distribution_demo_auth.erl',
    'test/distribution_broker_cases.erl', 'test/distribution_plugin_cases.erl']);
  execFileSync('erl', ['-noshell', '-pa', dir, '-eval',
    'application:ensure_all_started(crypto), ' +
    'ok = distribution_broker_cases:run(), ' +
    'ok = distribution_plugin_cases:run(), halt().'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      BEAM2JS_DIST_USERNAME: 'test-user',
      BEAM2JS_DIST_PASSWORD: 'test-password',
    },
  });
} finally {
  rmSync(dir, {recursive: true, force: true});
}
