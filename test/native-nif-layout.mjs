import assert from 'node:assert/strict';
import {nativeBifs, nativeNifImplementations, nativeNifModules} from '../runtime/otp/native-bifs.mjs';
import {Runtime} from '../runtime/beam2js.mjs';
import {charlist} from '../runtime/otp/term.mjs';

const expectedModules = [
  'unicode', 'string', 'io', 'error_logger', 'file', 'os', 'math', 'binary',
  'erts_internal', 'atomics', 'persistent_term', 'maps', 'erts_debug', 'ets', 're', 'prim_tty', 'lists',
  'application', 'group_history', 'init', 'code', 'beam2js_user', 'net_kernel', 'beam2js_dist',
  'prim_file', 'prim_buffer', 'erl_prim_loader',
];
assert.deepEqual(nativeNifImplementations.map(implementation => implementation.module), expectedModules);
assert.deepEqual(nativeBifs().map(([module]) => module), expectedModules);
assert.deepEqual([...nativeNifModules], [...expectedModules, 'dom', 'http', 'crypto']);

for (const implementation of nativeNifImplementations) {
  const bifs = implementation.bifs();
  const functions = implementation.nif();
  const keys = bifs.map(([name, arity]) => `${name}/${arity}`);
  assert.equal(new Set(keys).size, keys.length, `duplicate ${implementation.module} function`);
  assert.deepEqual(functions.map(({name, arity}) => `${name}/${arity}`), keys,
    `${implementation.module} NIF and direct registry differ`);
  assert.ok(functions.every(fn => fn.exported && typeof fn.run === 'function'));
}

const io = nativeNifImplementations.find(implementation => implementation.module === 'io');
const printableRange = io.nif()[0].run({atom: Symbol.for}, [], undefined, {}, undefined);
assert.deepEqual(printableRange, {type: 'return', value: Symbol.for('latin1')});

const runtime = new Runtime();
const math = nativeNifImplementations.find(implementation => implementation.module === 'math');
const sin = math.nif().find(fn => fn.name === 'sin' && fn.arity === 1);
const sinResult = sin.run(runtime, [runtime.float(0)], undefined, {}, undefined);
assert.equal(runtime.floatValue(sinResult.value), 0);

const nifRuntime = new Runtime();
nifRuntime.registerModule(26, 'math', [
  {name: 'init', arity: 0, exported: true,
    run: rt => ({type: 'load_nif', name: charlist(rt, 'math'), info: rt.nil()})},
  ...math.bifs().map(([name, arity]) => ({
    name, arity, exported: true,
    run: rt => ({type: 'return', value: rt.atom('placeholder')}),
  })),
]);
await nifRuntime.invokeAsync('math', 'init', []);
const loadedSin = await nifRuntime.invokeAsync('math', 'sin', [nifRuntime.float(0)]);
assert.equal(nifRuntime.floatValue(loadedSin), 0);

const application = nativeNifImplementations.find(implementation => implementation.module === 'application');
const loadedApplications = application.nif().find(fn => fn.name === 'loaded_applications' && fn.arity === 0);
const applicationsResult = loadedApplications.run(runtime, [], undefined, {}, undefined);
assert.ok(runtime.isType('is_nonempty_list', applicationsResult.value));
console.log(`Verified ${expectedModules.length} module-specific NIF implementations`);
