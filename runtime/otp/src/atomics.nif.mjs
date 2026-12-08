import {defineNativeModule} from '../native-module.mjs';
import * as common from '../erts_helpers.mjs';
const {badarg, arrayFor, slot, wrap, checkIncrement} = common;

const atom = (rt, name) => rt.atom(name);
const implementation = defineNativeModule('atomics', def => {
// --- atomics ---------------------------------------------------------------------
  def('get', 2, (rt, [ref, index]) => {
    const array = arrayFor(rt, ref, 'atomics');
    return array.values[slot(rt, array, index)];
  });
  def('put', 3, (rt, [ref, index, value]) => {
    const array = arrayFor(rt, ref, 'atomics');
    const i = slot(rt, array, index);
    array.values[i] = wrap(array, checkIncrement(rt, value));
    return atom(rt, 'ok');
  });
  def('add', 3, (rt, [ref, index, increment]) => {
    const array = arrayFor(rt, ref, 'atomics');
    const i = slot(rt, array, index);
    array.values[i] = wrap(array, array.values[i] + checkIncrement(rt, increment));
    return atom(rt, 'ok');
  });
  def('add_get', 3, (rt, [ref, index, increment]) => {
    const array = arrayFor(rt, ref, 'atomics');
    const i = slot(rt, array, index);
    array.values[i] = wrap(array, array.values[i] + checkIncrement(rt, increment));
    return array.values[i];
  });
  def('exchange', 3, (rt, [ref, index, desired]) => {
    const array = arrayFor(rt, ref, 'atomics');
    const i = slot(rt, array, index);
    const old = array.values[i];
    array.values[i] = wrap(array, checkIncrement(rt, desired));
    return old;
  });
  def('compare_exchange', 4, (rt, [ref, index, expected, desired]) => {
    const array = arrayFor(rt, ref, 'atomics');
    const i = slot(rt, array, index);
    checkIncrement(rt, expected);
    const replacement = wrap(array, checkIncrement(rt, desired));
    if (array.values[i] !== wrap(array, expected)) return array.values[i];
    array.values[i] = replacement;
    return atom(rt, 'ok');
  });
  def('info', 1, (rt, [ref]) => {
    const array = arrayFor(rt, ref, 'atomics');
    const size = BigInt(array.values.length);
    const [min, max] = array.signed ? [-(1n << 63n), (1n << 63n) - 1n] : [0n, (1n << 64n) - 1n];
    return rt.map([[atom(rt, 'size'), size], [atom(rt, 'max'), max], [atom(rt, 'min'), min],
      [atom(rt, 'memory'), 40n + 8n * size]]);
  });

  });

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
