import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {Runtime} from '../runtime/beam2js.mjs';
import {runtimeHelperResources} from './runtime-files.mjs';

const dir = mkdtempSync(join(tmpdir(), 'beam2js-dom-http-'));
const run = (command, args) => execFileSync(command, args, {encoding: 'utf8', timeout: 30000});
const compiler = resolve('_build/default/bin/beam2js');
const originalFetch = globalThis.fetch;
let nodeServer;
let browser;
let cancelObserved = false;
let timeoutObserved = false;

try {
  run('erlc', ['-o', dir, 'fixtures/dom_http_probe.erl', 'runtime/otp/src/http.erl']);
  run(compiler, [join(dir, 'http.beam'), join(dir, 'http.mjs')]);
  run(compiler, [join(dir, 'dom_http_probe.beam'), join(dir, 'dom_http_probe.mjs')]);

  const runtime = new Runtime();
  (await import(pathToFileURL(join(dir, 'http.mjs')))).register(runtime);
  (await import(pathToFileURL(join(dir, 'dom_http_probe.mjs')))).register(runtime);

  assert.equal(typeof originalFetch, 'function', 'Node.js global fetch is required');
  nodeServer = createServer((request, response) => {
    if (request.url === '/node-sync') {
      response.writeHead(201, {'content-type': 'text/plain', 'x-client': request.headers['x-client']});
      response.end('node-sync');
    } else if (request.url === '/node-async') {
      response.writeHead(202, {'content-type': 'text/plain'});
      response.end('node-async');
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve, reject) => {
    nodeServer.once('error', reject);
    nodeServer.listen(0, '127.0.0.1', resolve);
  });
  const nodeAddress = nodeServer.address();
  const nodeBase = `http://127.0.0.1:${nodeAddress.port}`;

  const binary = value => {
    const bytes = new TextEncoder().encode(value);
    return runtime.bitstring(bytes, bytes.length * 8);
  };
  const charlist = value => {
    let term = runtime.nil();
    for (const character of Array.from(value).reverse()) {
      term = runtime.cons(BigInt(character.codePointAt(0)), term);
    }
    return term;
  };
  const characters = term => {
    const chars = [];
    while (runtime.isType('is_nonempty_list', term)) {
      chars.push(Number(runtime.listHead(term)));
      term = runtime.listTail(term);
    }
    return String.fromCodePoint(...chars);
  };

  const nodeSync = runtime.spawnProcess('dom_http_probe', 'sync',
    [binary(`${nodeBase}/node-sync`)]);
  const nodeSyncResult = await nodeSync.result;
  assert.equal(runtime.tupleElement(nodeSyncResult, 1), runtime.atom('ok'));
  const nodeSyncResponse = runtime.tupleElement(nodeSyncResult, 2);
  assert.equal(runtime.tupleElement(runtime.tupleElement(nodeSyncResponse, 1), 2), 201n);
  assert.equal(new TextDecoder().decode(runtime.bitstringBytes(
    runtime.tupleElement(nodeSyncResponse, 3))), 'node-sync');

  const nodeAsync = runtime.spawnProcess('dom_http_probe', 'async',
    [binary(`${nodeBase}/node-async`)]);
  const nodeAsyncResponse = await nodeAsync.result;
  assert.equal(runtime.tupleElement(runtime.tupleElement(nodeAsyncResponse, 1), 2), 202n);
  assert.equal(new TextDecoder().decode(runtime.bitstringBytes(
    runtime.tupleElement(nodeAsyncResponse, 3))), 'node-async');

  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({url, init});
    if (url.endsWith('/cancel') || url.endsWith('/timeout')) {
      return new Promise((resolve, reject) => {
        const abort = () => {
          if (url.endsWith('/cancel')) cancelObserved = true;
          else timeoutObserved = true;
          reject(new DOMException('Aborted', 'AbortError'));
        };
        if (init.signal?.aborted) abort();
        else init.signal?.addEventListener('abort', abort, {once: true});
      });
    }
    if (url.endsWith('/failure')) throw new TypeError('CORS denied');
    const bytes = url.endsWith('/sync') ? Uint8Array.of(123, 255) : new TextEncoder().encode('ok');
    return {
      status: url.endsWith('/sync') ? 201 : 200,
      statusText: url.endsWith('/sync') ? 'Created' : 'OK',
      headers: {entries: () => [['content-type', 'application/octet-stream'], ['x-result', 'ready']]},
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };

  const sync = runtime.spawnProcess('dom_http_probe', 'sync',
    [binary('https://api.example.test/sync')]);
  const syncResult = await sync.result;
  assert.equal(runtime.tupleElement(syncResult, 1), runtime.atom('ok'));
  const syncResponse = runtime.tupleElement(syncResult, 2);
  const statusLine = runtime.tupleElement(syncResponse, 1);
  assert.equal(characters(runtime.tupleElement(statusLine, 1)), 'HTTP/1.1');
  assert.equal(runtime.tupleElement(statusLine, 2), 201n);
  assert.equal(characters(runtime.tupleElement(statusLine, 3)), 'Created');
  assert.deepEqual([...runtime.bitstringBytes(runtime.tupleElement(syncResponse, 3))], [123, 255]);
  assert.equal(characters(runtime.tupleElement(runtime.listHead(
    runtime.tupleElement(syncResponse, 2)), 1)), 'content-type');
  assert.equal(calls[0].init.method, 'GET');
  assert.deepEqual(calls[0].init.headers, [['x-client', 'beam2js']]);
  assert.equal(calls[0].init.redirect, 'follow');

  const simple = runtime.spawnProcess('dom_http_probe', 'request',
    [charlist('https://api.example.test/simple')]);
  const simpleResult = await simple.result;
  assert.equal(runtime.tupleElement(simpleResult, 1), runtime.atom('ok'));
  assert.equal(characters(runtime.tupleElement(
    runtime.tupleElement(simpleResult, 2), 3)), 'ok');

  const simple3 = runtime.spawnProcess('dom_http_probe', 'request3',
    [binary('https://api.example.test/simple3')]);
  const simple3Result = await simple3.result;
  assert.equal(runtime.tupleElement(simple3Result, 1), runtime.atom('ok'));

  const post = runtime.spawnProcess('dom_http_probe', 'post',
    [binary('http://api.example.test/post')]);
  const postResult = await post.result;
  assert.equal(runtime.tupleElement(postResult, 1), runtime.atom('ok'));
  assert.equal(calls[3].init.method, 'POST');
  assert.equal(calls[3].init.headers[1][0], 'content-type');
  assert.equal(calls[3].init.headers[1][1], 'application/json');
  assert.equal(new TextDecoder().decode(calls[3].init.body), '{"ok":true}');

  const asyncRequest = runtime.spawnProcess('dom_http_probe', 'async',
    [binary('https://api.example.test/async')]);
  const asyncResponse = await asyncRequest.result;
  assert.equal(runtime.isType('is_tuple', asyncResponse), true);
  assert.equal(runtime.tupleElement(runtime.tupleElement(asyncResponse, 1), 2), 200n);
  assert.deepEqual([...runtime.bitstringBytes(runtime.tupleElement(asyncResponse, 3))],
    [...new TextEncoder().encode('ok')]);

  const failureRequest = runtime.spawnProcess('dom_http_probe', 'sync',
    [binary('https://api.example.test/failure')]);
  const failure = await failureRequest.result;
  assert.equal(runtime.tupleElement(failure, 1), runtime.atom('error'));
  assert.equal(runtime.tupleElement(
    runtime.tupleElement(failure, 2), 1), runtime.atom('failed_connect'));

  const timeout = runtime.spawnProcess('dom_http_probe', 'timeout',
    [binary('https://api.example.test/timeout')]);
  const timeoutResult = await timeout.result;
  assert.equal(runtime.tupleElement(timeoutResult, 1), runtime.atom('error'));
  assert.equal(runtime.tupleElement(timeoutResult, 2), runtime.atom('timeout'));
  assert.equal(timeoutObserved, true);

  const cancel = runtime.spawnProcess('dom_http_probe', 'cancel',
    [binary('https://api.example.test/cancel')]);
  const cancelResult = await cancel.result;
  assert.equal(runtime.tupleElement(cancelResult, 1), runtime.atom('ok'));
  assert.equal(runtime.isType('is_reference', runtime.tupleElement(cancelResult, 2)), true);
  assert.equal(cancelObserved, true);

  browser = await chromium.launch();
  const page = await browser.newPage();
  const pageErrors = [];
  const browserRequests = [];
  const browserLoads = [];
  const browserConsoleErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') browserConsoleErrors.push(message.text());
  });
  page.on('requestfailed', request => browserLoads.push(
    `${request.url()}: ${request.failure()?.errorText}`));
  const browserRunner = `
    import {Runtime} from '/runtime/beam2js.mjs';
    import * as httpModule from '/modules/http.mjs';
    import * as probe from '/modules/dom_http_probe.mjs';
    const runtime = new Runtime({moduleBaseURL: new URL('/modules/', document.baseURI)});
    httpModule.register(runtime);
    probe.register(runtime);
    const binary = value => {
      const bytes = new TextEncoder().encode(value);
      return runtime.bitstring(bytes, bytes.length * 8);
    };
    const status = response =>
      Number(runtime.tupleElement(runtime.tupleElement(response, 1), 2));
    const body = response => new TextDecoder().decode(
      runtime.bitstringBytes(runtime.tupleElement(response, 3)));
    (async () => {
      const sync = runtime.spawnProcess('dom_http_probe', 'sync',
        [binary('http://beam2js.test/api/sync')]);
      const syncResult = await sync.result;
      const syncResponse = runtime.tupleElement(syncResult, 2);
      const async = runtime.spawnProcess('dom_http_probe', 'async',
        [binary('https://api.example.test/api/async')]);
      const asyncResponse = await async.result;
      return {
        sync: {status: status(syncResponse), body: body(syncResponse)},
        async: {status: status(asyncResponse), body: body(asyncResponse)},
      };
    })().then(value => { window.httpResults = value; }, error => {
      window.httpFailure = error?.stack ?? String(error);
    });
  `;
  const browserResources = new Map([
    ['/', ['text/html', '<!doctype html><script type="module" src="/runner.mjs"></script>']],
    ['/runner.mjs', ['text/javascript', browserRunner]],
    ['/runtime/beam2js.mjs', ['text/javascript', readFileSync('runtime/beam2js.mjs', 'utf8')]],
    ['/runtime/distribution.mjs',
      ['text/javascript', readFileSync('runtime/distribution.mjs', 'utf8')]],
    ['/modules/http.mjs', ['text/javascript', readFileSync(join(dir, 'http.mjs'), 'utf8')]],
    ['/modules/dom_http_probe.mjs',
      ['text/javascript', readFileSync(join(dir, 'dom_http_probe.mjs'), 'utf8')]],
    ['/modules/http.nif.mjs', ['text/javascript', readFileSync('runtime/otp/src/http.nif.mjs', 'utf8')]],
    ...runtimeHelperResources('/runtime/', body => ['text/javascript', body]),
  ]);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    browserLoads.push(`${route.request().method()} ${url.href}`);
    const resource = browserResources.get(url.pathname);
    if (url.origin === 'http://beam2js.test' && resource) {
      return route.fulfill({contentType: resource[0], body: resource[1]});
    }
    if (url.origin === 'http://beam2js.test' && url.pathname === '/api/sync') {
      browserRequests.push({url: url.href, method: route.request().method()});
      return route.fulfill({
        status: 201,
        contentType: 'text/plain',
        headers: {'x-browser-client': route.request().headers()['x-client'] ?? ''},
        body: 'browser-sync',
      });
    }
    if (url.origin === 'https://api.example.test' && url.pathname === '/api/async') {
      browserRequests.push({url: url.href, method: route.request().method()});
      return route.fulfill({
        status: 202,
        contentType: 'text/plain',
        headers: {'access-control-allow-origin': 'http://beam2js.test'},
        body: 'browser-async',
      });
    }
    return route.abort();
  });
  await page.goto('http://beam2js.test/');
  try {
    await page.waitForFunction(() => window.httpResults !== undefined || window.httpFailure !== undefined,
      null, {timeout: 15000});
  } catch (error) {
    throw new Error(`${error.message}; page errors: ${pageErrors.join(' | ')}; ` +
      `console errors: ${browserConsoleErrors.join(' | ')}; requests: ${browserLoads.join(' | ')}`);
  }
  assert.deepEqual(pageErrors, []);
  const browserFailure = await page.evaluate(() => window.httpFailure ?? null);
  assert.equal(browserFailure, null, browserFailure ?? 'browser HTTP test failed');
  assert.deepEqual(await page.evaluate(() => window.httpResults), {
    sync: {status: 201, body: 'browser-sync'},
    async: {status: 202, body: 'browser-async'},
  });
  assert.deepEqual(browserRequests.map(({method}) => method), ['GET', 'GET']);
} finally {
  globalThis.fetch = originalFetch;
  if (browser) await browser.close();
  if (nodeServer?.listening) {
    await new Promise(resolve => nodeServer.close(resolve));
  }
  rmSync(dir, {recursive: true, force: true});
}
