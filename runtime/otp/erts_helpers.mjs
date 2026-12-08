// Shared helpers for native implementations of erts and library modules.
import {
  CONS, FLOAT, TUPLE, BITSTRING, MAP, NIL, FUN, REFERENCE,
  is, isAtom, isMap, listToArray, arrayToList, charlistText, termKey, compareExact, parseIntegerPrefix,
  latin1Text, binary, md5, formatShort, charlist,
} from './term.mjs';

export const badarg = rt => rt.raiseError(rt.atom('badarg'));

const reservedWords = new Set(['after', 'and', 'andalso', 'band', 'begin', 'bnot', 'bor', 'bsl', 'bsr', 'bxor',
  'case', 'catch', 'cond', 'div', 'else', 'end', 'fun', 'if', 'let', 'maybe', 'not', 'of', 'or', 'orelse',
  'receive', 'rem', 'try', 'when', 'xor']);
function atomText(name) {
  if (/^[a-z][A-Za-z0-9_@]*$/.test(name) && !reservedWords.has(name)) return name;
  return `'${name.replace(/[\\']/g, '\\$&').replace(/[\x00-\x1f\x7f]/g,
    c => `\\x{${c.charCodeAt(0).toString(16)}}`)}'`;
}

// Writes a term in ~w syntax, as the emulator's term printer does.
export function writeTerm(rt, term) {
  if (typeof term === 'bigint') return String(term);
  if (isAtom(term)) return atomText(Symbol.keyFor(term));
  if (is(term, FLOAT)) return formatShort(rt.floatValue(term));
  if (is(term, TUPLE)) {
    const items = [];
    for (let i = 1; i <= rt.tupleSize(term); i++) items.push(writeTerm(rt, rt.tupleElement(term, i)));
    return `{${items.join(',')}}`;
  }
  if (term === rt.nil() || is(term, CONS)) {
    const items = [];
    while (is(term, CONS)) {
      items.push(writeTerm(rt, rt.listHead(term)));
      term = rt.listTail(term);
    }
    return term === rt.nil() ? `[${items.join(',')}]` : `[${items.join(',')}|${writeTerm(rt, term)}]`;
  }
  if (is(term, BITSTRING)) {
    const [bytes, bits] = term[1];
    const items = [];
    for (let i = 0; i < bits >> 3; i++) items.push(String(bytes[i]));
    if (bits & 7) items.push(`${bytes[bits >> 3] >> (8 - (bits & 7))}:${bits & 7}`);
    return `<<${items.join(',')}>>`;
  }
  if (isMap(term)) {
    return `#{${orderedEntries(rt, term).map(([k, v]) => `${writeTerm(rt, k)} => ${writeTerm(rt, v)}`).join(',')}}`;
  }
  for (const [test, bif] of [['is_pid', 'pid_to_list'], ['is_reference', 'ref_to_list'],
    ['is_function', 'fun_to_list'], ['is_port', 'port_to_list']]) {
    if (rt.isType(test, term)) return charlistText(rt.callBif(bif, [term]));
  }
  return String(term);
}

// Map entries in map-key order, cached per (immutable) map term.
const sortedEntries = new WeakMap();
export function orderedEntries(rt, map) {
  let entries = sortedEntries.get(map);
  if (!entries) {
    entries = rt.mapEntries(map).sort((a, b) => compareExact(rt, a[0], b[0]));
    sortedEntries.set(map, entries);
  }
  return entries;
}

export const requireMap = (rt, map) => {
  if (!isMap(map)) rt.raiseError(rt.tuple([rt.atom('badmap'), map]));
};

// Iterators over small maps are returned as {K, V, {K2, V2, ... none}} chains
// of up to this many entries, like OTP's flatmap iterators.
const CHAIN = 32;

export function mapNext(rt, path, map, accumulator) {
  if (!isMap(map)) badarg(rt);
  const entries = orderedEntries(rt, map);
  let chunk;
  let rest;
  if (typeof path === 'bigint') {
    if (path < 0n || path > BigInt(entries.length)) badarg(rt);
    const start = Number(path);
    if (accumulator !== rt.atom('iterator')) {
      chunk = entries.slice(start);
      rest = null;
    } else {
      chunk = entries.slice(start, start + CHAIN);
      rest = start + CHAIN < entries.length ? rt.cons(BigInt(start + CHAIN), map) : null;
    }
  } else {
    const keys = listToArray(path);
    if (keys === null) badarg(rt);
    const take = accumulator === rt.atom('iterator') ? keys.slice(0, CHAIN) : keys;
    chunk = take.map(key => {
      const value = rt.mapGet(map, key);
      if (value === null) badarg(rt);
      return [key, value];
    });
    rest = keys.length > take.length ? rt.cons(arrayToList(rt, keys.slice(take.length)), map) : null;
  }
  if (accumulator === rt.atom('iterator')) {
    let result = rest ?? rt.atom('none');
    for (let i = chunk.length - 1; i >= 0; i--) result = rt.tuple([chunk[i][0], chunk[i][1], result]);
    return result;
  }
  if (listToArray(accumulator) === null) badarg(rt);
  return arrayToList(rt, chunk.map(entry => rt.tuple(entry)), accumulator);
}

export function termType(rt, term) {
  if (typeof term === 'bigint') {
    return rt.atom(term >= -(1n << 59n) && term < (1n << 59n) ? 'fixnum' : 'bignum');
  }
  if (isAtom(term)) return rt.atom('atom');
  switch (term[0]) {
    case FLOAT: return rt.atom('hfloat');
    case NIL: return rt.atom('nil');
    case TUPLE: return rt.atom('tuple');
    case MAP: return rt.atom(term[1].length > 32 ? 'hashmap' : 'flatmap');
    case BITSTRING: return rt.atom(term[1][1] <= 64 * 8 ? 'heap_binary' : 'refc_binary');
    default: break;
  }
  if (rt.isType('is_nonempty_list', term)) return rt.atom('list');
  if (rt.isType('is_pid', term)) return rt.atom('pid');
  if (rt.isType('is_reference', term)) return rt.atom('ref');
  if (rt.isType('is_function', term)) return rt.atom(term[1].external ? 'export' : 'fun');
  return rt.atom('port');
}

// erts_internal:list_to_integer/2: {Int, Rest} | no_integer | not_a_list | badarg.
export function listToIntegerPrefix(rt, list, base) {
  if (typeof base !== 'bigint' || base < 2n || base > 36n) return rt.atom('badarg');
  const chars = [];
  let cursor = list;
  if (!rt.isType('is_list', cursor)) return rt.atom('not_a_list');
  while (rt.isType('is_nonempty_list', cursor)) {
    const head = rt.listHead(cursor);
    if (typeof head !== 'bigint' || head < 0n || head > 0x10ffffn) break;
    chars.push(String.fromCodePoint(Number(head)));
    cursor = rt.listTail(cursor);
  }
  const text = chars.join('');
  const parsed = parseIntegerPrefix(text, Number(base));
  if (!parsed) return rt.atom('no_integer');
  let rest = list;
  for (let i = 0; i < parsed.length; i++) rest = rt.listTail(rest);
  return rt.tuple([parsed.value, rest]);
}

export function binaryToIntegerStrict(rt, bin, base) {
  if (!is(bin, BITSTRING) || bin[1][1] % 8 !== 0 || typeof base !== 'bigint' || base < 2n || base > 36n) {
    return rt.atom('badarg');
  }
  const text = latin1Text(bin[1][0].subarray(0, bin[1][1] / 8));
  const parsed = parseIntegerPrefix(text, Number(base));
  if (!parsed || parsed.length !== text.length) return rt.atom('badarg');
  return parsed.value;
}

// Per-runtime state: persistent terms, atomics and counters arrays.
const state = new WeakMap();
export function runtimeState(rt) {
  let found = state.get(rt);
  if (!found) {
    found = {persistent: new Map(), arrays: new Map()};
    state.set(rt, found);
  }
  return found;
}

export function arrayFor(rt, ref, kind) {
  if (!rt.isType('is_reference', ref)) badarg(rt);
  const array = runtimeState(rt).arrays.get(ref[1]);
  if (!array || array.kind !== kind) badarg(rt);
  return array;
}

export function slot(rt, array, index) {
  if (typeof index !== 'bigint' || index < 1n || index > BigInt(array.values.length)) badarg(rt);
  return Number(index) - 1;
}

export const wrap = (array, value) => array.signed ? BigInt.asIntN(64, value) : BigInt.asUintN(64, value);

export function checkValue(rt, array, value) {
  if (typeof value !== 'bigint') badarg(rt);
  const [min, max] = array.signed ? [-(1n << 63n), (1n << 63n) - 1n] : [0n, (1n << 64n) - 1n];
  if (value < min || value > max) badarg(rt);
  return value;
}

export function checkIncrement(rt, value) {
  if (typeof value !== 'bigint' || value < -(1n << 63n) || value >= (1n << 64n)) badarg(rt);
  return value;
}

export function newArray(rt, kind, size, signed) {
  if (typeof size !== 'bigint' || size < 1n || size > (1n << 28n)) badarg(rt);
  const ref = rt.makeRef();
  runtimeState(rt).arrays.set(ref[1], {kind, signed, values: new Array(Number(size)).fill(0n)});
  return ref;
}

// erts_internal:beamfile_chunk/2: the contents of an IFF chunk of a BEAM file.
export function beamChunk(bytes, id) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || latin1Text(bytes.subarray(0, 4)) !== 'FOR1' || latin1Text(bytes.subarray(8, 12)) !== 'BEAM') {
    return null;
  }
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const name = latin1Text(bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4);
    if (name === id) return bytes.subarray(offset + 8, offset + 8 + size);
    offset += 8 + ((size + 3) & ~3);
  }
  return null;
}

