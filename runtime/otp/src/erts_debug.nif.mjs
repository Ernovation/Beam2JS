import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
const {CONS, FLOAT, TUPLE, BITSTRING, MAP, FUN, REFERENCE, is, isAtom, isMap} = term;

const badarg = rt => rt.raiseError(rt.atom('badarg'));
const atom = (rt, name) => rt.atom(name);
const implementation = defineNativeModule('erts_debug', def => {
// --- erts_debug -----------------------------------------------------------------
  // Sizes follow the 64-bit BEAM heap layout; sharing is JavaScript object identity.
  const MIN_SMALL = -(1n << 59n), MAX_SMALL = (1n << 59n) - 1n;
  const termWords = (rt, root, seen) => {
    let words = 0;
    const stack = [root];
    while (stack.length) {
      const term = stack.pop();
      if (typeof term === 'bigint') {
        if (term < MIN_SMALL || term > MAX_SMALL) {
          const magnitude = term < 0n ? -term : term;
          words += 1 + Math.ceil(magnitude.toString(2).length / 64);
        }
        continue;
      }
      if (!Array.isArray(term)) continue;
      if (seen) {
        if (seen.has(term)) continue;
        seen.add(term);
      }
      switch (term[0]) {
        case CONS: words += 2; stack.push(term[1][0], term[1][1]); break;
        case FLOAT: words += 2; break;
        case TUPLE: {
          const size = rt.tupleSize(term);
          words += 1 + size;
          for (let i = 1; i <= size; i++) stack.push(rt.tupleElement(term, i));
          break;
        }
        case BITSTRING: {
          const bytes = Math.ceil(term[1][1] / 8);
          words += bytes <= 64 ? 2 + Math.ceil(bytes / 8) : 8;
          break;
        }
        case MAP: {
          const entries = rt.mapEntries(term);
          words += entries.length <= 32 ? 4 + 2 * entries.length : 3 * entries.length + Math.ceil(entries.length / 4);
          for (const [key, value] of entries) stack.push(key, value);
          break;
        }
        case FUN: {
          const data = rt.funValue(term);
          if (data.external) break;
          words += 3 + data.environment.length;
          stack.push(...data.environment);
          break;
        }
        case REFERENCE: words += 3; break;
        default: break;
      }
    }
    return words;
  };
  const internalState = new WeakSet();
  def('flat_size', 1, (rt, [term]) => BigInt(termWords(rt, term)));
  def('size', 1, (rt, [term]) => BigInt(termWords(rt, term, new Set())));
  def('same', 2, (rt, [a, b]) => atom(rt, a === b ? 'true' : 'false'));
  def('copy_shared', 1, (rt, [term]) => term);
  def('copy_shared', 2, (rt, [term]) => term);
  // Bitstrings carry no bit offset here, so an "unaligned" copy is an equal fresh bitstring.
  def('unaligned_bitstring', 2, (rt, [bits, offset]) => {
    if (!is(bits, BITSTRING) || typeof offset !== 'bigint' || offset < 0n || offset > 7n) badarg(rt);
    return rt.bitstring(Uint8Array.from(bits[1][0].subarray(0, Math.ceil(bits[1][1] / 8))), bits[1][1]);
  });
  def('set_internal_state', 2, (rt, [key, value]) => {
    if (key === rt.atom('available_internal_state')) {
      if (value !== rt.atom('true') && value !== rt.atom('false')) badarg(rt);
      const previous = internalState.has(rt);
      if (value === rt.atom('true')) internalState.add(rt);
      else internalState.delete(rt);
      return atom(rt, previous ? 'true' : 'false');
    }
    if (!internalState.has(rt)) rt.raiseError(rt.atom('undef'));
    switch (isAtom(key) ? Symbol.keyFor(key) : '') {
      case 'sleep': {
        // Blocks the whole emulator, like a scheduler thread sleeping in BEAM.
        if (typeof value !== 'bigint' || value < 0n) badarg(rt);
        const ms = Number(value < 60000n ? value : 60000n);
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
        } catch {
          for (const end = Date.now() + ms; Date.now() < end;);
        }
        return atom(rt, 'true');
      }
      case 'reds_left':
      case 'process_uniq_counter':
        if (typeof value !== 'bigint' || value < 0n) badarg(rt);
        return atom(rt, 'true');
      case 'force_gc':
        return atom(rt, 'true');
      default:
        return badarg(rt);
    }
  });
  def('get_internal_state', 1, (rt, [key]) => {
    if (key === rt.atom('available_internal_state')) return atom(rt, internalState.has(rt) ? 'true' : 'false');
    if (!internalState.has(rt)) rt.raiseError(rt.atom('undef'));
    if (key === rt.atom('reds_left')) return 4000n;
    if (is(key, TUPLE) && rt.tupleSize(key) === 2 && rt.tupleElement(key, 1) === rt.atom('binary_info')) {
      const bits = rt.tupleElement(key, 2);
      if (!is(bits, BITSTRING)) badarg(rt);
      const size = BigInt(Math.ceil(bits[1][1] / 8));
      return rt.tuple([atom(rt, 'refc_binary'), size, rt.tuple([atom(rt, 'binary'), BigInt(rt.binaryCapacity(bits))]), 0n]);
    }
    return badarg(rt);
  });
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
