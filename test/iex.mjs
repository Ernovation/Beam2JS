import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {chromium} from 'playwright';

const compiler = resolve('_build/default/bin/beam2js');
const dir = mkdtempSync(join(tmpdir(), 'beam2js-iex-'));
let server, browser, page;
try {
  execFileSync('erlc', ['-o', dir, 'runtime/otp/src/beam2js_iex.erl']);
  let log = '';
  server = spawn(compiler, ['serve', '--port', '0', '--pa', dir],
    {stdio: ['ignore', 'pipe', 'pipe']});
  const base = await new Promise((resolvePort, reject) => {
    const timer = setTimeout(() => reject(new Error(`server startup timed out: ${log}`)), 30000);
    const read = chunk => {
      log += chunk;
      const match = /Serving on (http:\/\/127\.0\.0\.1:\d+)\//.exec(log);
      if (match) { clearTimeout(timer); resolvePort(match[1]); }
    };
    server.stdout.on('data', read);
    server.stderr.on('data', read);
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`server exited (${code}): ${log}`)); });
  });
  browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
  page = await browser.newPage();
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.goto(`${base}/examples/iex/`);
  const output = page.locator('#terminal pre');
  await output.getByText('iex(1)>', {exact: false}).waitFor({timeout: 120000});
  const input = page.getByRole('textbox', {name: 'IEx shell input'});
  const evaluate = async (text, expected) => {
    await input.pressSequentially(text);
    await input.press('Enter');
    await page.waitForFunction(expected => document.querySelector('#terminal pre').textContent.includes(expected),
      expected, {timeout: 120000});
  };
  const promptCount = (await output.textContent()).match(/\biex\(\d+\)>/g)?.length ?? 0;
  await input.pressSequentially('i()');
  await input.press('Enter');
  await page.waitForFunction(promptCount => {
    const text = document.querySelector('#terminal pre').textContent;
    return text.includes('** (EXIT') ||
      (text.includes('** (RuntimeError)') && (text.match(/\biex\(\d+\)>/g)?.length ?? 0) > promptCount);
  }, promptCount, {timeout: 120000});
  const initialInfoOutput = await output.textContent();
  assert.match(initialInfoOutput, /\*\* \(RuntimeError\)/,
    'i() should report the missing previous result');
  assert.doesNotMatch(initialInfoOutput, /\*\* \(EXIT/,
    'a missing previous result should not terminate the IEx shell');
  const promptCountBeforeCompletion = (await output.textContent()).match(/\biex\(\d+\)>/g)?.length ?? 0;
  await input.pressSequentially(':erla');
  await input.press('Tab');
  await page.waitForFunction(() => {
    const text = document.querySelector('#terminal pre').textContent;
    return text.includes('erlang') || text.includes('ERROR: Shell process terminated!');
  }, null, {timeout: 120000});
  const completionOutput = await output.textContent();
  assert.match(completionOutput, /erlang/,
    'tab completion of :erla should include :erlang');
  assert.doesNotMatch(completionOutput, /ERROR: Shell process terminated!|Failure while translating/,
    'tab completion should not terminate the IEx shell');
  await input.press('Enter');
  await page.waitForFunction(promptCount => {
    const text = document.querySelector('#terminal pre').textContent;
    return (text.match(/\biex\(\d+\)>/g)?.length ?? 0) > promptCount;
  }, promptCountBeforeCompletion, {timeout: 120000});
  await evaluate('Enum.map(1..3, &(&1 * 2))', '[2, 4, 6]');
  await evaluate('IO.puts(IO.ANSI.red("red"))', 'red');
  assert.equal(await page.evaluate(() => Array.from(document.querySelectorAll('#terminal pre span'))
    .some(span => span.style.color !== '')), true);
  assert.ok(requests.includes('/modules/beam2js_iex.mjs'));
  assert.ok(requests.includes('/modules/Elixir.IEx.Server.mjs'));
  assert.ok(requests.some(path => path === '/modules/Elixir.Enum.mjs'));
  assert.ok(!requests.some(path => path.endsWith('.beam')), 'browser must not download BEAM files');
  assert.deepEqual(errors, []);
  await page.getByRole('button', {name: 'Stop shell'}).click();
  await page.getByText('IEx stopped.', {exact: true}).waitFor();
  console.log('IEx passed browser startup, evaluation, ANSI output and on-demand Elixir loading');
} catch (error) {
  if (page) console.error(await page.locator('#terminal').innerText());
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    const exited = new Promise(resolveExit => server.once('exit', resolveExit));
    server.kill();
    await exited;
  }
  rmSync(dir, {recursive: true, force: true});
}
