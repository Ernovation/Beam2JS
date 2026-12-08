// HTTP filesystem with an in-memory writable overlay: server files are
// read-only, while files and directories created by Erlang code live in the
// runtime's memory and shadow server paths. Descriptors and buffers belong to
// one runtime; ordinary file data is never evaluated as JavaScript.
import {BITSTRING, TUPLE, is, isAtom, listToArray, arrayToList, charlist, charlistText, binary} from './term.mjs';

export const states = new WeakMap();
export const badarg = rt => rt.raiseError(rt.atom('badarg'));
export const error = (rt, reason) => rt.tuple([rt.atom('error'), rt.atom(reason)]);
export const ok = (rt, value) => rt.tuple([rt.atom('ok'), value]);
export const asyncIO = run => ({type: 'async', run});
export function state(rt) {
  if (!states.has(rt)) {
    states.set(rt, {cwd: rt.fileBaseURL, handles: new WeakMap(), buffers: new WeakMap(), paths: [rt.moduleBaseURL],
      overlay: new Map()});
  }
  return states.get(rt);
}
export function integer(rt, value) {
  if (typeof value !== 'bigint' || value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) badarg(rt);
  return Number(value);
}
export function text(rt, term) {
  const value = isAtom(term) ? Symbol.keyFor(term) :
    is(term, BITSTRING) ? new TextDecoder().decode(rt.bitstringBytes(term)) : charlistText(term);
  if (value === null || value === undefined) badarg(rt);
  const decoded = is(term, BITSTRING) ? value.replace(/\0$/, '') : value;
  if (decoded.includes('\0')) badarg(rt);
  return decoded;
}
export function url(rt, name) {
  const result = new URL(text(rt, name), state(rt).cwd);
  if (!['http:', 'https:', 'file:'].includes(result.protocol)) badarg(rt);
  return result.href;
}
export async function request(rt, path, method = 'GET') {
  let response;
  try {
    response = await rt.fetchFile(path, {method});
  } catch (cause) {
    // Transport errors are IO errors, not missing files or successful empty reads.
    if (!(cause instanceof TypeError)) throw cause;
    return {reason: 'eio'};
  }
  if (!response.ok) {
    if (response.headers.get('content-type')?.startsWith('application/vnd.beam2js.file+json')) {
      const data = await json(response);
      if (['enoent', 'enotdir', 'eacces', 'einval'].includes(data?.error)) return {reason: data.error};
    }
    return {reason: response.status === 404 ? 'enoent' :
      response.status === 401 || response.status === 403 ? 'eacces' : 'eio'};
  }
  return {response};
}
export async function json(response) {
  try { return await response.json(); }
  catch (error) {
    if (!(error instanceof SyntaxError) && !(error instanceof TypeError)) throw error;
    return null;
  }
}
export async function readFile(rt, path) {
  const entry = overlayEntry(rt, path);
  if (entry) return entry.type === 'regular' ? ok(rt, binary(rt, entry.bytes.slice())) : error(rt, 'eisdir');
  const result = await request(rt, path);
  if (result.reason) return error(rt, result.reason);
  try {
    return ok(rt, binary(rt, new Uint8Array(await result.response.arrayBuffer())));
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    return error(rt, 'eio');
  }
}
// Reads a whole file (overlay or server) for runtime natives such as
// code:load_abs; resolves to bytes or an error reason name.
export async function readFileBytes(rt, name) {
  const path = url(rt, name);
  const entry = overlayEntry(rt, path);
  if (entry) return entry.type === 'regular' ? entry.bytes.slice() : 'eisdir';
  const result = await request(rt, path);
  if (result.reason) return result.reason;
  try {
    return new Uint8Array(await result.response.arrayBuffer());
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    return 'eio';
  }
}
export function handle(rt, ref) {
  const value = state(rt).handles.get(ref);
  if (!value) badarg(rt);
  return value;
}
export function buffer(rt, ref) {
  const value = state(rt).buffers.get(ref);
  if (!value) badarg(rt);
  return value;
}
export function take(rt, ref, size) {
  const value = buffer(rt, ref), n = integer(rt, size);
  if (n > value.bytes.length) badarg(rt);
  const result = binary(rt, value.bytes.slice(0, n));
  value.bytes = value.bytes.slice(n);
  return result;
}
export function read(rt, ref, offset, size, advance) {
  const value = handle(rt, ref), n = integer(rt, size), pos = integer(rt, offset ?? BigInt(value.position));
  if (!n) return ok(rt, binary(rt, new Uint8Array()));
  if (pos >= value.bytes.length) return rt.atom('eof');
  const end = Math.min(value.bytes.length, pos + n);
  if (advance) value.position = end;
  return ok(rt, binary(rt, value.bytes.slice(pos, end)));
}
export function info(rt, size, timestamp = 0, metadata = {}) {
  return rt.tuple([rt.atom('file_info'), BigInt(size), rt.atom(metadata.type ?? 'regular'), rt.atom(metadata.access ?? 'read'),
    BigInt(metadata.atime ?? timestamp), BigInt(metadata.mtime ?? timestamp), BigInt(metadata.ctime ?? timestamp),
    BigInt(metadata.mode ?? 0o100444), 1n, 0n, 0n, 0n, 0n, 0n]);
}
export async function metadata(rt, path, operation) {
  const target = new URL(path);
  target.search = `beam2js=${operation}`;
  const result = await request(rt, target.href);
  if (result.reason) return result;
  if (!result.response.headers.get('content-type')?.startsWith('application/vnd.beam2js.file+json')) {
    return {reason: 'enotsup'};
  }
  const value = await json(result.response);
  return value === null || typeof value !== 'object' ? {reason: 'eio'} : {value};
}
export async function stat(rt, path) {
  const entry = overlayEntry(rt, path);
  if (entry) return overlayInfo(rt, entry);
  const result = await metadata(rt, path, 'stat');
  if (result.value) {
    const data = result.value;
    if (!Number.isSafeInteger(data.size) || data.size < 0 ||
        !['regular', 'directory', 'symlink', 'other', 'device'].includes(data.type) ||
        !['atime', 'mtime', 'ctime', 'mode'].every(key => Number.isSafeInteger(data[key]))) {
      return error(rt, 'eio');
    }
    return info(rt, data.size, 0, data);
  }
  if (!['enotsup', 'enoent'].includes(result.reason)) return error(rt, result.reason);
  const head = await request(rt, path, 'HEAD');
  if (head.reason) return error(rt, head.reason);
  const length = head.response.headers.get('content-length');
  let size = length === null ? NaN : Number(length);
  if (!Number.isSafeInteger(size) || size < 0) {
    const get = await readFile(rt, path);
    if (rt.tupleElement(get, 1) === rt.atom('error')) return get;
    size = rt.bitstringBytes(rt.tupleElement(get, 2)).length;
  }
  const date = Date.parse(head.response.headers.get('last-modified'));
  return info(rt, size, Number.isFinite(date) ? Math.floor(date / 1000) : 0);
}
export const overlayKey = path => path.length > 1 && path.endsWith('/') && !path.endsWith('//') ? path.slice(0, -1) : path;
export function parentKey(key) {
  const index = key.lastIndexOf('/');
  return index <= key.indexOf('//') + 1 ? null : key.slice(0, index);
}
export function overlayEntry(rt, path) {
  return state(rt).overlay.get(overlayKey(path));
}
export const now = () => Math.floor(Date.now() / 1000);
export function overlayInfo(rt, entry) {
  return info(rt, entry.type === 'regular' ? entry.bytes.length : 0, entry.mtime,
    {type: entry.type, access: 'read_write', mode: entry.type === 'regular' ? 0o100644 : 0o40755});
}
// The type of an overlay or server path, or null when it does not exist.
export async function pathType(rt, path) {
  const entry = overlayEntry(rt, path);
  if (entry) return entry.type;
  const result = await stat(rt, path);
  return rt.tupleElement(result, 1) === rt.atom('error') ? null : Symbol.keyFor(rt.tupleElement(result, 3));
}
export async function parentIsDirectory(rt, path) {
  const parent = parentKey(overlayKey(path));
  return parent === null || await pathType(rt, parent + '/') === 'directory';
}
export function overlayChildren(rt, path) {
  const key = overlayKey(path);
  return [...state(rt).overlay.keys()].filter(child => parentKey(child) === key);
}
export async function openWritable(rt, path, flags) {
  const has = name => flags.includes(rt.atom(name));
  let entry = overlayEntry(rt, path);
  if (!entry) {
    const type = await pathType(rt, path);
    if (type === 'directory') return error(rt, 'eisdir');
    if (type === null && !await parentIsDirectory(rt, path)) return error(rt, 'enoent');
    let bytes = new Uint8Array();
    if (type !== null && !has('exclusive')) {
      const result = await readFile(rt, path);
      if (rt.tupleElement(result, 1) === rt.atom('error')) return result;
      bytes = rt.bitstringBytes(rt.tupleElement(result, 2)).slice();
    } else if (type !== null) {
      return error(rt, 'eexist');
    }
    entry = {type: 'regular', bytes, mtime: now()};
    state(rt).overlay.set(overlayKey(path), entry);
  } else if (entry.type === 'directory') {
    return error(rt, 'eisdir');
  } else if (has('exclusive')) {
    return error(rt, 'eexist');
  }
  if (has('write') && !has('read') && !has('append')) entry.bytes = new Uint8Array();
  const ref = rt.makeRef();
  state(rt).handles.set(ref, {
    get bytes() { return entry.bytes; },
    position: 0, entry, writable: true, readable: has('read'), append: has('append'),
  });
  return ok(rt, ref);
}
export function writeAt(rt, value, offset, data) {
  if (!value.writable) return error(rt, 'ebadf');
  const chunks = (listToArray(data) ?? badarg(rt)).map(chunk => rt.bitstringBytes(chunk));
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const start = value.append ? value.entry.bytes.length : offset;
  const end = start + length;
  let bytes = value.entry.bytes;
  if (end > bytes.length) {
    bytes = new Uint8Array(end);
    bytes.set(value.entry.bytes);
  }
  let position = start;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    position += chunk.length;
  }
  value.entry.bytes = bytes;
  value.entry.mtime = now();
  return end;
}
export function modulePath(rt, name) {
  const path = text(rt, name);
  // erl_prim_loader's object requests refer to BEAM names, but this runtime's
  // object format is a generated ES module. Do not fetch a BEAM as a fallback.
  return path.endsWith('.beam')
    ? new URL(`${encodeURIComponent(path.split('/').pop().slice(0, -5))}.mjs`, rt.moduleBaseURL).href
    : new URL(path, path.endsWith('.mjs') && !/[/:]/.test(path) ? rt.moduleBaseURL : state(rt).cwd).href;
}
export async function loaderRead(rt, file, paths = state(rt).paths) {
  const name = text(rt, file);
  const candidates = name.endsWith('.beam') || /[/:]/.test(name)
    ? [modulePath(rt, file)]
    : paths.map(path => new URL(name, path.endsWith('/') ? path : path + '/').href);
  let result = error(rt, 'enoent');
  for (const path of candidates) {
    result = await readFile(rt, path);
    if (rt.tupleElement(result, 1) === rt.atom('ok')) return {result, path};
    if (rt.tupleElement(result, 2) !== rt.atom('enoent')) break;
  }
  return {result};
}

// Creates a writable in-memory directory and its missing ancestors.
export function makeMemoryDirectory(rt, path) {
  let key = overlayKey(new URL(path, state(rt).cwd).href);
  const overlay = state(rt).overlay;
  while (key !== null && !overlay.has(key)) {
    overlay.set(key, {type: 'directory', mtime: now()});
    key = parentKey(key);
  }
}

