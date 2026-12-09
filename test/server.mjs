import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {
  closeSync, copyFileSync, ftruncateSync, mkdirSync, mkdtempSync, openSync,
  readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {chromium} from 'playwright';

const compiler = resolve('_build/default/bin/beam2js');
const dir = mkdtempSync(join(tmpdir(), 'beam2js-server-'));
const servers = [];

function serve(args, env = process.env) {
  const child = spawn(compiler, ['serve', '--port', '0', ...args], {
    stdio: ['ignore', 'pipe', 'pipe'], env,
  });
  servers.push(child);
  let output = '';
  return new Promise((resolvePort, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start: ${output}`)), 30000);
    const read = chunk => {
      output += chunk;
      const match = /Serving on (http:\/\/127\.0\.0\.1:\d+)\//.exec(output);
      if (match) {
        clearTimeout(timer);
        resolvePort(match[1]);
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', code => reject(new Error(`server exited with ${code}: ${output}`)));
  });
}

async function get(base, path, method = 'GET') {
  const response = await fetch(base + path, {method});
  return {status: response.status, type: response.headers.get('content-type'), body: await response.text()};
}

try {
  const beams = join(dir, 'beams');
  const browserBeams = join(dir, 'browser');
  const distributionBeams = join(dir, 'distribution');
  const nifs = join(dir, 'nifs');
  for (const path of [beams, browserBeams, distributionBeams, nifs, join(dir, 'v1'), join(dir, 'v2')]) {
    mkdirSync(path);
  }
  execFileSync('erlc', ['-o', beams, 'examples/server/server_demo.erl']);
  execFileSync('erlc', ['-o', beams, 'fixtures/distribution_cases.erl']);
  execFileSync('erlc', ['-o', browserBeams, 'examples/browser/browser_demo.erl']);
  execFileSync('erlc', ['-Werror', '-o', distributionBeams,
    'src/beam2js_dist_ws_plugin.erl']);
  execFileSync('erlc', ['-Werror', '-pa', distributionBeams, '-o', distributionBeams,
    'examples/distribution/distribution_demo.erl',
    'examples/distribution/distribution_demo_auth.erl',
    'runtime/otp/src/beam2js_dist.erl',
    'fixtures/distribution_cases.erl', 'runtime/otp/src/dom.erl']);
  writeFileSync(join(dir, 'v1', 'versioned.erl'), '-module(versioned).\n-export([v/0]).\nv() -> one.\n');
  writeFileSync(join(dir, 'v2', 'versioned.erl'),
    '-module(versioned).\n-export([v/0, w/0]).\nv() -> two.\nw() -> {two, 2}.\n');
  for (const version of ['v1', 'v2']) {
    execFileSync('erlc', ['-o', join(dir, version), join(dir, version, 'versioned.erl')]);
  }
  const oversized = openSync(join(beams, 'oversized.beam'), 'w');
  try {
    ftruncateSync(oversized, 32 * 1024 * 1024 + 1);
  } finally {
    closeSync(oversized);
  }
  writeFileSync(join(nifs, 'probe.nif.mjs'), 'export function nif() { return []; }\n');
  writeFileSync(join(beams, 'beside.nif.mjs'), 'export function nif() { return []; }\n');
  // Every OTP module compiles, so a hand-assembled BEAM provides an unsupported instruction.
  execFileSync('erl', ['-noshell', '-eval',
    'Is=[{label,1},{func_info,{atom,unsupported_demo},{atom,f},0},{label,2},{trim,2000,0},return], ' +
    '{ok,B}=beam_asm:module({unsupported_demo,[{f,0}],[],#{},[{function,f,0,2,Is}],3},[],[],[]), ' +
    `ok=file:write_file("${join(beams, 'unsupported_demo.beam')}",B), halt().`]);

  // Default mode: every module on the code path, plus a static document root.
  const base = await serve(['--pa', beams, '--nif-dir', nifs]);
  assert.equal((await get(base, '/dist')).status, 503);
  const ordsets = await get(base, '/modules/ordsets.mjs');
  assert.equal(ordsets.status, 200);
  assert.equal(ordsets.type, 'text/javascript; charset=utf-8');
  const ordsetsBeam = execFileSync('erl', ['-noshell', '-eval',
    'io:format("~s", [code:which(ordsets)]), halt().'], {encoding: 'utf8'});
  const expected = join(dir, 'ordsets.mjs');
  execFileSync(compiler, [ordsetsBeam, expected]);
  assert.equal(ordsets.body, readFileSync(expected, 'utf8'));
  assert.equal((await get(base, '/modules/server_demo.mjs')).status, 200);
  const oversizedModule = await get(base, '/modules/oversized.mjs');
  assert.equal(oversizedModule.status, 500);
  assert.match(oversizedModule.body, /input exceeds 32 MiB/);
  const head = await get(base, '/modules/ordsets.mjs', 'HEAD');
  assert.deepEqual([head.status, head.type, head.body], [200, 'text/javascript; charset=utf-8', '']);
  const missingHead = await get(base, '/missing-static-file', 'HEAD');
  assert.deepEqual([missingHead.status, missingHead.body], [404, '']);

  assert.equal((await get(base, '/modules/lists.mjs')).status, 200);
  const unsupported = await get(base, '/modules/unsupported_demo.mjs');
  assert.equal(unsupported.status, 500);
  assert.match(unsupported.body, /^beam2js: unsupported_demo: .*unsupported instruction/);
  // Object files are served too, for code:which/1 and tools such as beam_disasm.
  const beam = await get(base, '/modules/ordsets.beam');
  assert.equal(beam.status, 200);
  assert.ok(beam.body.startsWith('FOR1'));
  for (const path of ['/modules/no_such_module.mjs', '/modules/no_such_module.beam', '/modules/..%2Fpackage.mjs',
    '/modules/%2E%2E.mjs', '/modules/.hidden.mjs', '/modules/a%00b.mjs', '/modules/.nif.mjs',
    '/modules/..%2F..%2F..%2Fetc%2Fpasswd', '/modules/no_such.nif.mjs']) {
    assert.equal((await get(base, path)).status, 404, path);
  }
  assert.equal((await get(base, '/modules/probe.nif.mjs')).body, readFileSync(join(nifs, 'probe.nif.mjs'), 'utf8'));
  assert.equal((await get(base, '/modules/beside.nif.mjs')).status, 200);
  const runtime = await get(base, '/runtime/beam2js.mjs');
  assert.equal(runtime.status, 200);
  assert.equal(runtime.type, 'text/javascript; charset=utf-8');
  assert.equal((await get(base, '/examples/server/')).type, 'text/html; charset=utf-8');
  const welcome = await get(base, '/');
  assert.equal(welcome.status, 200);
  assert.match(welcome.body, /href="\/modules\/"/);
  const listing = await get(base, '/examples/shell/?beam2js=list');
  assert.equal(listing.type, 'application/vnd.beam2js.file+json');
  assert.ok(JSON.parse(listing.body).includes('index.html'));
  const metadata = JSON.parse((await get(base, '/examples/shell/index.html?beam2js=stat')).body);
  assert.equal(metadata.type, 'regular');
  assert.equal(metadata.size, readFileSync('examples/shell/index.html').length);
  assert.equal(JSON.parse((await get(base, '/examples/shell/?beam2js=stat')).body).type, 'directory');
  assert.equal(JSON.parse((await get(base, '/README.md?beam2js=list')).body).error, 'enotdir');
  for (const path of ['/..%2fREADME.md?beam2js=stat', '/a%00b?beam2js=list',
    '/%5c..%5cREADME.md?beam2js=stat']) {
    assert.equal((await get(base, path)).status, 404, path);
  }

  // Restricted mode: only listed directories; NIFs may sit beside the BEAM files.
  const restricted = await serve(['--beam-dir', beams, '--beam-dir', join(dir, 'v1'), '--no-root',
    '--module-root', 'js']);
  assert.equal((await get(restricted, '/js/server_demo.mjs')).status, 200);
  assert.equal((await get(restricted, '/js/beside.nif.mjs')).status, 200);
  assert.equal((await get(restricted, '/?beam2js=list')).status, 404);
  assert.equal((await get(restricted, '/README.md?beam2js=stat')).status, 404);
  for (const path of ['/js/ordsets.mjs', '/js/probe.nif.mjs', '/modules/server_demo.mjs', '/runtime/beam2js.mjs']) {
    assert.equal((await get(restricted, path)).status, 404, path);
  }

  // Compiled output is cached until the BEAM file changes.
  const first = await get(restricted, '/js/versioned.mjs');
  assert.equal((await get(restricted, '/js/versioned.mjs')).body, first.body);
  copyFileSync(join(dir, 'v2', 'versioned.beam'), join(dir, 'v1', 'versioned.beam'));
  const second = await get(restricted, '/js/versioned.mjs');
  assert.notEqual(second.body, first.body);
  assert.match(second.body, /name: "w"/);

  // The browser demo is served from its own folder: the application module is
  // compiled, while the generic DOM module and static bootstrap are served
  // from the document root/runtime bundle.
  const demo = await serve([
    '--beam-dir', browserBeams, '--module-root', '/modules/',
    '--nif-dir', 'examples/browser',
  ]);
  const testCredentials = {
    ...process.env,
    BEAM2JS_DIST_USERNAME: 'test-user',
    BEAM2JS_DIST_PASSWORD: 'test-password',
  };
  const distributionDemo = await serve([
    '--beam-dir', distributionBeams, '--module-root', '/modules/',
    '--nif-dir', 'runtime/otp/lib', '--pa', distributionBeams,
    '--websocket-plugin', 'distribution_demo_auth',
    '--max-distribution-term-depth', '80',
  ], testCredentials);
  const authenticatedBase = await serve([
    '--pa', beams, '--pa', distributionBeams, '--nif-dir', nifs,
    '--websocket-plugin', 'distribution_demo_auth',
  ], testCredentials);
  const rateLimitedDemo = await serve([
    '--pa', beams, '--pa', distributionBeams, '--nif-dir', 'runtime/otp/lib',
    '--websocket-plugin', 'distribution_demo_auth',
    '--max-distribution-messages-per-minute', '1',
  ], testCredentials);
  const demoModule = await get(demo, '/modules/browser_demo.mjs');
  execFileSync(compiler, [join(browserBeams, 'browser_demo.beam'), join(dir, 'browser_demo.mjs')]);
  assert.equal(demoModule.body, readFileSync(join(dir, 'browser_demo.mjs'), 'utf8'));
  assert.equal((await get(demo, '/examples/browser/main.mjs')).body,
    readFileSync('examples/browser/main.mjs', 'utf8'));
  assert.equal((await get(demo, '/modules/dom.nif.mjs')).status, 200);
  assert.equal((await get(demo, '/runtime/otp/lib/dom.mjs')).status, 200);
  assert.equal((await get(demo, '/runtime/otp/lib/dom.nif.mjs')).status, 200);
  assert.equal((await get(demo, '/runtime/otp/lib/http.mjs')).status, 200);
  assert.equal((await get(demo, '/runtime/otp/lib/http.nif.mjs')).status, 200);

  const browser = await chromium.launch();
  try {
    const errors = [];
    const authPage = await browser.newPage();
    authPage.on('pageerror', error => errors.push(error));
    await authPage.goto(`${distributionDemo}/examples/distribution/`);
    await authPage.waitForFunction(() =>
      document.getElementById('status').textContent === 'Enter your server credentials to connect.');
    const admissionResult = await authPage.evaluate(async () => {
      const endpoint = new URL('/dist', location.href);
      endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(endpoint);
      const nextMessage = () => new Promise(resolve =>
        socket.addEventListener('message', event => resolve(JSON.parse(event.data)), {once: true}));
      const challengePromise = nextMessage();
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, {once: true});
        socket.addEventListener('error', reject, {once: true});
      });
      const challenge = await challengePromise;
      socket.send(JSON.stringify({type: 'register', pid: {node: challenge.node, id: '1'}}));
      const refusal = await nextMessage();
      await new Promise(resolve => socket.addEventListener('close', resolve, {once: true}));
      return {refusal: refusal.type, maxTermDepth: challenge.max_term_depth};
    });
    assert.deepEqual(admissionResult, {refusal: 'error', maxTermDepth: 80},
      'the server advertises its depth limit and blocks commands before admission');
    const rateLimitResult = await authPage.evaluate(async rateLimitedUrl => {
      const endpoint = new URL('/dist', rateLimitedUrl);
      endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(endpoint);
      const nextMessage = () => new Promise(resolve =>
        socket.addEventListener('message', event => resolve(JSON.parse(event.data)), {once: true}));
      const challengePromise = nextMessage();
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, {once: true});
        socket.addEventListener('error', reject, {once: true});
      });
      const challenge = await challengePromise;
      const atom = name => [119, name.length, ...new TextEncoder().encode(name)];
      const integer = value => [97, value];
      const binary = value => {
        const bytes = new TextEncoder().encode(value);
        return [109, (bytes.length >>> 24) & 255, (bytes.length >>> 16) & 255,
          (bytes.length >>> 8) & 255, bytes.length & 255, ...bytes];
      };
      const request = [131, 104, 4, ...atom('authenticate'), ...integer(0),
        ...binary('test-user'), ...binary('wrong-password')];
      const encoded = btoa(String.fromCharCode(...request));
      const frame = {
        type: 'application_message', version: 1, node: challenge.node,
        from: {node: challenge.node, id: '1'}, term: encoded,
      };
      const firstResponsePromise = nextMessage();
      socket.send(JSON.stringify(frame));
      const firstResponse = await firstResponsePromise;
      const secondResponsePromise = nextMessage();
      socket.send(JSON.stringify(frame));
      const secondResponse = await secondResponsePromise;
      await new Promise(resolve => socket.addEventListener('close', resolve, {once: true}));
      return [firstResponse.type, secondResponse.type];
    }, rateLimitedDemo);
    assert.deepEqual(rateLimitResult, ['application_message', 'error'],
      'per-connection request rate limit applies before authentication');
    await authPage.fill('#username', 'test-user');
    await authPage.fill('#password', 'wrong-password');
    await authPage.click('#authenticate');
    await authPage.waitForFunction(() =>
      document.getElementById('status').textContent.startsWith('Authentication failed.'));
    assert.equal(await authPage.inputValue('#local-pid'), 'Waiting...');
    await authPage.fill('#password', 'test-password');
    await authPage.click('#authenticate');
    await authPage.waitForFunction(() => document.getElementById('local-pid').value !== 'Waiting...');
    await authPage.close();

    const page = await browser.newPage();
    const requested = [];
    page.on('pageerror', error => errors.push(error));
    page.on('request', request => requested.push(new URL(request.url()).pathname));
    await page.goto(`${base}/examples/server/`);
    await page.waitForFunction(() => document.getElementById('status').textContent !== 'Loading...' &&
      !document.getElementById('status').textContent.startsWith('Calling'), null, {timeout: 30000});
    assert.equal(await page.textContent('#status'), 'Done.');
    assert.deepEqual(await page.$$eval('#result dd', nodes => nodes.map(node => node.textContent)),
      ['[1, 3, 4, 5, 6, 7]', '[1, 5]', '[3, 7]', '[4, 6]']);
    assert.ok(requested.includes('/modules/server_demo.mjs'));
    assert.ok(requested.includes('/modules/ordsets.mjs'));
    await page.fill('#a', '9 2');
    await page.fill('#b', '2');
    await page.click('button[type=submit]');
    await page.waitForFunction(() => document.querySelector('#result dd')?.textContent === '[2, 9]');
    assert.deepEqual(errors, []);

    const demoPage = await browser.newPage();
    demoPage.on('pageerror', error => errors.push(error));
    await demoPage.goto(`${demo}/examples/browser/`);
    await demoPage.click('#button');
    await demoPage.waitForFunction(() => document.getElementById('message').textContent !== '',
      null, {timeout: 30000});
    await demoPage.click('#stop');
    await demoPage.waitForFunction(() => document.getElementById('status').textContent === 'Stopped.');
    assert.deepEqual(errors, []);

    const distributionPageA = await browser.newPage();
    const distributionPageB = await browser.newPage();
    const distributionPageC = await browser.newPage();
    for (const page of [distributionPageA, distributionPageB]) {
      page.on('pageerror', error => errors.push(error));
      await page.goto(`${distributionDemo}/examples/distribution/`);
      await page.waitForFunction(() =>
        document.getElementById('status').textContent === 'Enter your server credentials to connect.');
      await page.fill('#username', 'test-user');
      await page.fill('#password', 'test-password');
      await page.click('#authenticate');
    }
    distributionPageC.on('pageerror', error => errors.push(error));
    await distributionPageC.goto(`${distributionDemo}/examples/distribution/`);
    await distributionPageC.waitForFunction(() =>
      document.getElementById('status').textContent === 'Enter your server credentials to connect.');
    await distributionPageC.fill('#username', 'test-user');
    await distributionPageC.fill('#password', 'test-password');
    await distributionPageC.click('#authenticate');
    for (const page of [distributionPageA, distributionPageB, distributionPageC]) {
      await page.waitForFunction(() => document.getElementById('local-pid').value !== 'Waiting...');
    }
    const distributionPidA = await distributionPageA.inputValue('#local-pid');
    const distributionPidB = await distributionPageB.inputValue('#local-pid');
    const distributionPidC = await distributionPageC.inputValue('#local-pid');
    await distributionPageA.fill('#peer-pid', distributionPidB);
    await distributionPageA.click('#connect-peer');
    await distributionPageA.waitForFunction(() =>
      document.querySelectorAll('#peers [data-peer-state]').length === 1);
    await distributionPageA.fill('#peer-pid', distributionPidC);
    await distributionPageA.click('#connect-peer');
    await distributionPageA.waitForFunction(() =>
      document.querySelectorAll('#peers [data-peer-state]').length === 2);
    await distributionPageB.fill('#peer-pid', distributionPidA);
    await distributionPageB.click('#connect-peer');
    await distributionPageC.fill('#peer-pid', distributionPidA);
    await distributionPageC.click('#connect-peer');
    await distributionPageA.waitForFunction(() =>
      [...document.querySelectorAll('#peers [data-peer-state]')].every(item =>
        item.textContent.trim() === 'linked and monitored'));
    await distributionPageA.locator('#peers li').nth(0).locator('button').click();
    await distributionPageA.locator('#peers li').nth(1).locator('button').click();
    await distributionPageB.waitForFunction(() =>
      document.getElementById('messages').textContent?.includes('Hello from another browser!'));
    await distributionPageC.waitForFunction(() =>
      document.getElementById('messages').textContent?.includes('Hello from another browser!'));
    await distributionPageA.close();
    await distributionPageB.waitForFunction(() =>
      [...document.querySelectorAll('#peers [data-peer-state]')].some(item =>
        item.textContent?.includes('monitor: noconnection') &&
        item.textContent?.includes('link: noconnection')));
    await distributionPageB.close();
    await distributionPageC.close();
    assert.deepEqual(errors, []);

    const distA = await browser.newPage();
    const distB = await browser.newPage();
    for (const distPage of [distA, distB]) {
      distPage.on('pageerror', error => errors.push(error));
      await distPage.goto(authenticatedBase);
    }
    const peerPid = await distB.evaluate(async () => {
      const {Runtime} = await import('/runtime/beam2js.mjs');
      const {encodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const toBase64 = bytes => btoa(String.fromCharCode(...bytes));
      const endpoint = new URL('/dist', location.href);
      endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const runtime = new Runtime({moduleBaseURL: new URL('/modules/', location.href)});
      await runtime.connectDistribution(endpoint.href);
      await runtime.invokeAsync('distribution_cases', 'authenticate', []);
      await runtime.invokeAsync('distribution_cases', 'ready', []);
      const receiver = runtime.spawnProcess('distribution_cases', 'receive_one', []);
      await runtime.waitForDistributionRegistration(receiver.pid);
      window.__dist = {runtime, receiver};
      receiver.result.then(term => {
        window.__dist.received = term;
        if (window.__dist.expected) {
          window.__dist.receiveMatches =
            runtime.equalExact(term, window.__dist.expected);
        }
      }, error => { window.__dist.receiveError = String(error); });
      return toBase64(encodeDistributedTerm(runtime, receiver.pid));
    });
    const expectedMessage = await distA.evaluate(async remotePid => {
      const {Runtime} = await import('/runtime/beam2js.mjs');
      const {decodeDistributedTerm, encodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const fromBase64 = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
      const toBase64 = bytes => btoa(String.fromCharCode(...bytes));
      const endpoint = new URL('/dist', location.href);
      endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const runtime = new Runtime({moduleBaseURL: new URL('/modules/', location.href)});
      await runtime.connectDistribution(endpoint.href);
      await runtime.invokeAsync('distribution_cases', 'authenticate', []);
      await runtime.invokeAsync('distribution_cases', 'ready', []);
      const remote = decodeDistributedTerm(runtime, fromBase64(remotePid)).term;
      const sender = runtime.spawnProcess('distribution_cases', 'wait_down', []);
      await runtime.waitForDistributionRegistration(sender.pid);
      const reference = runtime.makeRef();
      const message = runtime.tuple([
        runtime.atom('payload'), sender.pid, reference,
        runtime.map([[runtime.atom('key'), runtime.tuple([remote, reference])]]),
      ]);
      if (await runtime.invokeAsync('distribution_cases', 'send_to', [remote, message]) !== message) {
        throw new Error('remote send did not return its message');
      }
      window.__dist = {runtime, sender};
      return toBase64(encodeDistributedTerm(runtime, message));
    }, peerPid);
    await distB.evaluate(async expected => {
      const {decodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const bytes = Uint8Array.from(atob(expected), character => character.charCodeAt(0));
      window.__dist.expected = decodeDistributedTerm(window.__dist.runtime, bytes).term;
      if (window.__dist.received) {
        window.__dist.receiveMatches =
          window.__dist.runtime.equalExact(window.__dist.received, window.__dist.expected);
      }
    }, expectedMessage);
    await distB.waitForFunction(() => window.__dist?.receiveMatches !== undefined,
      null, {timeout: 10000});
    assert.equal(await distB.evaluate(() => window.__dist.receiveMatches), true);

    const exitTarget = await distB.evaluate(async () => {
      const {runtime} = window.__dist;
      const {encodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const target = runtime.spawnProcess('distribution_cases', 'exit_on_stop', []);
      await runtime.waitForDistributionRegistration(target.pid);
      target.result.catch(() => {});
      return btoa(String.fromCharCode(...encodeDistributedTerm(runtime, target.pid)));
    });
    const monitorReason = await distA.evaluate(async encoded => {
      const {decodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const runtime = window.__dist.runtime;
      const target = decodeDistributedTerm(window.__dist.runtime,
        Uint8Array.from(atob(encoded), character => character.charCodeAt(0))).term;
      const watcher = runtime.spawnProcess('distribution_cases', 'monitor_and_stop', [target]);
      await runtime.waitForDistributionRegistration(watcher.pid);
      return (await watcher.result) === runtime.atom('custom');
    }, exitTarget);
    assert.equal(monitorReason, true, 'remote monitor did not deliver the target exit reason');

    const demonitorTarget = await distB.evaluate(async () => {
      const {runtime} = window.__dist;
      const {encodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const target = runtime.spawnProcess('distribution_cases', 'exit_on_stop', []);
      await runtime.waitForDistributionRegistration(target.pid);
      target.result.catch(() => { window.__dist.exitTargetDown = true; });
      return btoa(String.fromCharCode(...encodeDistributedTerm(runtime, target.pid)));
    });
    const demonitorResult = await distA.evaluate(async encoded => {
      const {decodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const runtime = window.__dist.runtime;
      const target = decodeDistributedTerm(runtime,
        Uint8Array.from(atob(encoded), character => character.charCodeAt(0))).term;
      const cancel = runtime.spawnProcess('distribution_cases', 'cancel_monitor', [target]);
      await runtime.waitForDistributionRegistration(cancel.pid);
      return (await cancel.result) === runtime.atom('clean');
    }, demonitorTarget);
    assert.equal(demonitorResult, true, 'remote demonitor left a stale DOWN message');

    const linkTarget = await distB.evaluate(async () => {
      const {runtime} = window.__dist;
      const {encodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const target = runtime.spawnProcess('distribution_cases', 'exit_on_stop', []);
      await runtime.waitForDistributionRegistration(target.pid);
      target.result.catch(() => {});
      return btoa(String.fromCharCode(...encodeDistributedTerm(runtime, target.pid)));
    });
    const linkReason = await distA.evaluate(async encoded => {
      const {decodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const runtime = window.__dist.runtime;
      const target = decodeDistributedTerm(runtime,
        Uint8Array.from(atob(encoded), character => character.charCodeAt(0))).term;
      const notification = runtime.spawnProcess('distribution_cases', 'wait_linked', []);
      const linked = runtime.spawnProcess('distribution_cases', 'link_trap', [target, notification.pid]);
      await Promise.all([
        runtime.waitForDistributionRegistration(notification.pid),
        runtime.waitForDistributionRegistration(linked.pid),
      ]);
      await notification.result;
      await runtime.invokeAsync('distribution_cases', 'send_to', [target, runtime.atom('stop')]);
      return (await linked.result) === runtime.atom('custom');
    }, linkTarget);
    assert.equal(linkReason, true, 'remote link did not propagate the target exit reason');

    const unlinkTarget = await distB.evaluate(async () => {
      const {runtime} = window.__dist;
      const {encodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const target = runtime.spawnProcess('distribution_cases', 'exit_on_stop', []);
      await runtime.waitForDistributionRegistration(target.pid);
      target.result.catch(() => {});
      return btoa(String.fromCharCode(...encodeDistributedTerm(runtime, target.pid)));
    });
    const unlinkResult = await distA.evaluate(async encoded => {
      const {decodeDistributedTerm} = await import('/runtime/otp/etf.mjs');
      const runtime = window.__dist.runtime;
      const target = decodeDistributedTerm(runtime,
        Uint8Array.from(atob(encoded), character => character.charCodeAt(0))).term;
      const unlinker = runtime.spawnProcess('distribution_cases', 'link_unlink', [target]);
      await runtime.waitForDistributionRegistration(unlinker.pid);
      return (await unlinker.result) === runtime.atom('clean');
    }, unlinkTarget);
    assert.equal(unlinkResult, true, 'remote unlink left a stale link signal');

    await distA.close();
    await distB.close();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
  console.log('Server compiled modules on request and served them to Node and Chromium');
} finally {
  for (const child of servers) child.kill();
  rmSync(dir, {recursive: true, force: true});
}
