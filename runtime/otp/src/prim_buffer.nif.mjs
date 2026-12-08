import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as fileSystem from '../file_system.mjs';
const {BITSTRING, TUPLE, is, isAtom, listToArray, arrayToList, charlist, charlistText, binary} = term;
const {states, badarg, error, ok, asyncIO, state, integer, text, url, request, json, readFile, readFileBytes, handle, buffer, take, read, info, metadata, stat, overlayKey, parentKey, overlayEntry, now, overlayInfo, pathType, parentIsDirectory, overlayChildren, openWritable, writeAt, modulePath, loaderRead, makeMemoryDirectory} = fileSystem;

const implementation = defineNativeModule('prim_buffer', def => {
  // prim_file's read-ahead implementation uses OTP's mutable prim_buffer.
  const buf = def;
  buf('on_load', 0, rt => rt.atom('ok'));
  buf('new', 0, rt => {
    const ref = rt.makeRef();
    state(rt).buffers.set(ref, {bytes: new Uint8Array(), locked: false});
    return ref;
  });
  buf('size', 1, (rt, [ref]) => BigInt(buffer(rt, ref).bytes.length));
  buf('peek_head', 1, (rt, [ref]) => binary(rt, buffer(rt, ref).bytes));
  buf('copying_read', 2, (rt, [ref, size]) => take(rt, ref, size));
  buf('skip', 2, (rt, [ref, size]) => { take(rt, ref, size); return rt.atom('ok'); });
  buf('write', 2, (rt, [ref, data]) => {
    const value = buffer(rt, ref), bytes = rt.bitstringBytes(rt.callBif('iolist_to_binary', [data]));
    const combined = new Uint8Array(value.bytes.length + bytes.length);
    combined.set(value.bytes); combined.set(bytes, value.bytes.length);
    value.bytes = combined;
    return rt.atom('ok');
  });
  buf('find_byte_index', 2, (rt, [ref, needle]) => {
    const n = integer(rt, needle);
    if (n > 255) badarg(rt);
    const index = buffer(rt, ref).bytes.indexOf(n);
    return index < 0 ? rt.atom('not_found') : ok(rt, BigInt(index));
  });
  buf('try_lock', 1, (rt, [ref]) => {
    const value = buffer(rt, ref);
    if (value.locked) return rt.atom('busy');
    value.locked = true;
    return rt.atom('acquired');
  });
  buf('unlock', 1, (rt, [ref]) => { buffer(rt, ref).locked = false; return rt.atom('ok'); });

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
