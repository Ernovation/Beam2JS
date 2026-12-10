import {createServer} from 'node:http';
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {extname, resolve, sep} from 'node:path';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const build = resolve(root, '_build/perf');
const profiles = resolve(build, 'profiles');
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
const args = {};
for (let index = 2; index < process.argv.length; index++) {
  const item = process.argv[index];
  if (!item.startsWith('--')) throw new Error(`unexpected argument: ${item}`);
  const value = process.argv[++index];
  if (value === undefined || value.startsWith('--')) throw new Error(`missing value for ${item}`);
  args[item.slice(2)] = value;
}
const caseName = args.case ?? 'arithmetic';
const size = Number(args.size ?? defaults[caseName]);
const kind = args.kind ?? 'cpu';
if (!Object.hasOwn(defaults, caseName)) throw new Error(`unknown case: ${caseName}`);
if (!Number.isSafeInteger(size) || size < 1) throw new Error('--size must be a positive safe integer');
if (!['cpu', 'heap'].includes(kind)) throw new Error('--kind must be cpu or heap');
mkdirSync(profiles, {recursive: true});

const roots = new Map([
  ['/runtime/', resolve(root, 'runtime')],
  ['/build/', build],
]);
const server = createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  if (pathname === '/') {
    response.writeHead(200, {'content-type': 'text/html'});
    response.end('<!doctype html><title>Beam2JS benchmark</title>');
    return;
  }
  const mount = [...roots].find(([prefix]) => pathname.startsWith(prefix));
  if (!mount) {
    response.writeHead(404).end();
    return;
  }
  const [prefix, directory] = mount;
  const file = resolve(directory, pathname.slice(prefix.length));
  if (file !== directory && !file.startsWith(`${directory}${sep}`)) {
    response.writeHead(403).end();
    return;
  }
  try {
    const body = readFileSync(file);
    const contentType = extname(file) === '.mjs' ? 'text/javascript' : 'application/octet-stream';
    response.writeHead(200, {'content-type': contentType, 'cache-control': 'no-store'});
    response.end(body);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`Could not serve ${pathname}: ${error.message}`);
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});

let browser;
try {
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const session = await page.context().newCDPSession(page);
  await session.send('Runtime.enable');
  await page.evaluate(async () => {
    const {Runtime} = await import('/runtime/beam2js.mjs');
    const runtime = new Runtime({moduleBaseURL: new URL('/build/', location.href)});
    await runtime.loadModule('lists');
    await runtime.loadModule('maps');
    await runtime.loadModule('perf_workloads');
    window.beam2jsBench = runtime;
  });

  const execute = async ({caseName, size, iterations}) => page.evaluate(async ({caseName, size, iterations}) => {
    const runtime = window.beam2jsBench;
    const invoke = () => ['process', 'link', 'monitor', 'selective_receive'].includes(caseName)
      ? runtime.invokeAsync('perf_workloads', 'run', [runtime.atom(caseName), BigInt(size)])
      : Promise.resolve(runtime.invoke('perf_workloads', 'run', [runtime.atom(caseName), BigInt(size)]));
    const durations = [];
    const usedHeapBefore = performance.memory?.usedJSHeapSize ?? null;
    let result;
    for (let i = 0; i < iterations; i++) {
      const start = performance.now();
      result = await invoke();
      durations.push(performance.now() - start);
    }
    return {
      case: caseName,
      input_size: size,
      result: String(result),
      samples_ms: durations,
      used_heap_before: usedHeapBefore,
      used_heap_after: performance.memory?.usedJSHeapSize ?? null,
    };
  }, {caseName, size, iterations});

  await execute({caseName, size, iterations: 3});
  const heapBefore = await session.send('Runtime.getHeapUsage');
  let measured;
  let profile;
  if (kind === 'cpu') {
    await session.send('Profiler.enable');
    await session.send('Profiler.setSamplingInterval', {interval: 1000});
    await session.send('Profiler.start');
    measured = await execute({caseName, size, iterations: 10});
    profile = (await session.send('Profiler.stop')).profile;
    writeFileSync(resolve(profiles, `browser-${caseName}.cpuprofile`), JSON.stringify(profile));
  } else {
    await session.send('HeapProfiler.enable');
    await session.send('HeapProfiler.startSampling', {samplingInterval: 2048});
    measured = await execute({caseName, size, iterations: 10});
    profile = (await session.send('HeapProfiler.stopSampling')).profile;
    writeFileSync(resolve(profiles, `browser-${caseName}.heapprofile`), JSON.stringify(profile));
  }
  const heapAfterWorkload = await session.send('Runtime.getHeapUsage');
  let heapAfterGc;
  if (kind === 'heap') {
    await session.send('HeapProfiler.collectGarbage');
    heapAfterGc = await session.send('Runtime.getHeapUsage');
  }
  measured.heap_before = heapBefore;
  measured.heap_after_workload = heapAfterWorkload;
  measured.heap_after_gc = heapAfterGc;
  measured.chromium = browser.version();
  measured.kind = kind;
  measured.profile = resolve(profiles, `browser-${caseName}.${kind === 'cpu' ? 'cpuprofile' : 'heapprofile'}`);
  console.log(JSON.stringify(measured, null, 2));
} finally {
  if (browser) await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
