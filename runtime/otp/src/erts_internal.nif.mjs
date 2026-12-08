import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as common from '../erts_helpers.mjs';
const {BITSTRING, is, isMap, arrayToList, charlist, charlistText, binary, md5, compareExact} = term;
const {badarg, writeTerm, orderedEntries, mapNext, termType, listToIntegerPrefix, binaryToIntegerStrict, runtimeState, newArray, arrayFor, slot, wrap, checkValue, checkIncrement, beamChunk} = common;

const atom = (rt, name) => rt.atom(name);
const implementation = defineNativeModule('erts_internal', def => {
// --- erts_internal -------------------------------------------------------------
  const termToString = (rt, term, limit) => {
    let text = writeTerm(rt, term);
    if (limit !== rt.atom('undefined')) {
      if (typeof limit !== 'bigint' || limit < 0n) badarg(rt);
      if (BigInt(text.length) > limit) text = text.slice(0, Number(limit));
    }
    return charlist(rt, text);
  };
  def('term_to_string', 1, (rt, [term]) => termToString(rt, term, rt.atom('undefined')));
  def('term_to_string', 2, (rt, [term, limit]) => termToString(rt, term, limit));
  def('cmp_term', 2, (rt, [a, b]) => BigInt(compareExact(rt, a, b)));
  def('map_next', 3, (rt, [path, map, accumulator]) => mapNext(rt, path, map, accumulator));
  def('map_to_tuple_keys', 1, (rt, [map]) => {
    if (!isMap(map)) badarg(rt);
    return rt.tuple(orderedEntries(rt, map).map(([key]) => key));
  });
  def('map_hashmap_children', 1, rt => badarg(rt));
  def('term_type', 1, (rt, [term]) => termType(rt, term));
  def('list_to_integer', 2, (rt, [list, base]) => listToIntegerPrefix(rt, list, base));
  def('binary_to_integer', 2, (rt, [bin, base]) => binaryToIntegerStrict(rt, bin, base));
  def('time_unit', 0, () => 1000000000n);
  def('perf_counter_unit', 0, () => 1000000000n);
  def('is_system_process', 1, rt => atom(rt, 'false'));
  def('get_creation', 0, () => 0n);
  def('get_dflags', 0, rt => badarg(rt));
  def('no_aux_work_threads', 0, () => 0n);
  def('scheduler_wall_time', 1, rt => atom(rt, 'false'));
  def('system_check', 1, rt => atom(rt, 'ok'));
  def('garbage_collect', 1, rt => atom(rt, 'true'));
  def('check_process_code', 1, rt => atom(rt, 'false'));
  def('is_process_executing_dirty', 1, rt => atom(rt, 'false'));
  def('ets_super_user', 1, rt => atom(rt, 'true'));
  def('erase_persistent_terms', 0, rt => {
    runtimeState(rt).persistent.clear();
    return atom(rt, 'ok');
  });
  def('spawn_system_process', 3, (rt, [module, name, args]) =>
    ({type: 'tail', module: 'erlang', name: 'spawn', args: [module, name, args], external: true}));
  def('beamfile_chunk', 2, (rt, [bin, id]) => {
    if (!is(bin, BITSTRING) || bin[1][1] % 8 !== 0) badarg(rt);
    const found = beamChunk(bin[1][0].subarray(0, bin[1][1] / 8), charlistText(id) ?? badarg(rt));
    return found ? binary(rt, found) : atom(rt, 'undefined');
  });
  def('beamfile_module_md5', 1, (rt, [bin]) => {
    if (!is(bin, BITSTRING) || bin[1][1] % 8 !== 0) badarg(rt);
    const bytes = bin[1][0].subarray(0, bin[1][1] / 8);
    // The loader's MD5 covers these chunks in this order.
    const parts = ['AtU8', 'Code', 'StrT', 'ImpT', 'ExpT', 'FunT', 'LitT'].map(id => beamChunk(bytes, id));
    if (parts[0] === null || parts[1] === null) return atom(rt, 'undefined');
    const joined = [];
    for (const part of parts) if (part) joined.push(...part);
    return binary(rt, md5(Uint8Array.from(joined)));
  });
  def('atomics_new', 2, (rt, [size, options]) => {
    if (typeof options !== 'bigint') badarg(rt);
    return newArray(rt, 'atomics', size, (options & 1n) !== 0n);
  });
  def('counters_new', 1, (rt, [size]) => newArray(rt, 'counters', size, true));
  def('counters_get', 2, (rt, [ref, index]) => {
    const array = arrayFor(rt, ref, 'counters');
    return array.values[slot(rt, array, index)];
  });
  def('counters_add', 3, (rt, [ref, index, increment]) => {
    const array = arrayFor(rt, ref, 'counters');
    const i = slot(rt, array, index);
    array.values[i] = wrap(array, array.values[i] + checkIncrement(rt, increment));
    return atom(rt, 'ok');
  });
  def('counters_put', 3, (rt, [ref, index, value]) => {
    const array = arrayFor(rt, ref, 'counters');
    array.values[slot(rt, array, index)] = checkValue(rt, array, value);
    return atom(rt, 'ok');
  });
  def('counters_info', 1, (rt, [ref]) => {
    const array = arrayFor(rt, ref, 'counters');
    const size = BigInt(array.values.length);
    return rt.map([[atom(rt, 'size'), size], [atom(rt, 'memory'), 64n + 8n * size]]);
  });

  });

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
