// Shared loader and runtime helpers for native kernel module implementations.
import {
  BITSTRING, is, isAtom, arrayToList, charlist, charlistText, decodeUtf8,
} from './term.mjs';

// Modules made only of the native definitions below; the loader never fetches them.
export const nativeModules = new Set([
  'init', 'code', 'net_kernel', 'erl_prim_loader', 'application', 'beam2js_dist',
]);

const environments = new WeakMap();
export const histories = new WeakMap();
export function environment(rt) {
  if (!environments.has(rt)) environments.set(rt, new Map());
  return environments.get(rt);
}

export const badarg = rt => rt.raiseError(rt.atom('badarg'));
export const ok = rt => rt.atom('ok');

export function moduleName(rt, term) {
  if (!isAtom(term)) badarg(rt);
  return Symbol.keyFor(term);
}

export function binaryText(rt, value) {
  if (!is(value, BITSTRING) || value[1][1] % 8 !== 0) badarg(rt);
  const [bytes, bits] = value[1];
  const text = decodeUtf8(bytes.subarray(0, bits / 8));
  if (text === null) badarg(rt);
  return text;
}

// Where a loaded module came from, as code:which/1 and code:is_loaded/1 report it.
export function loadedFrom(rt, name) {
  if (nativeModules.has(name) || name === 'erlang') return rt.atom('preloaded');
  // The object file, as in OTP; the module itself was loaded from Name.mjs.
  return charlist(rt, new URL(`${encodeURIComponent(name)}.beam`, rt.moduleBaseURL).href);
}

export function isLoaded(rt, name) {
  return name === 'erlang' || rt.modules.has(name);
}

// An action that loads modules (suspending the process if needed) and then
// returns done(rt, failedNames).
export function load(names, done) {
  return {type: 'load', modules: names, done};
}

export function ensureLoaded(rt, term) {
  const name = moduleName(rt, term);
  return load([name], (rt, failed) => failed.length
    ? rt.tuple([rt.atom('error'), rt.atom('nofile')])
    : rt.tuple([rt.atom('module'), term]));
}

export function stringList(rt, values) {
  return arrayToList(rt, values.map(value => charlist(rt, String(value))));
}

export function initArguments(rt) {
  return Object.entries(rt.initArguments);
}

