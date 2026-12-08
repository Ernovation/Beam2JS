import {defineNativeModule} from '../native-module.mjs';
import {BITSTRING, bool, is} from '../term.mjs';
import {badarg, bytesOf, charactersTo} from '../stdlib_helpers.mjs';

const implementation = defineNativeModule('unicode', def => {
  def('characters_to_binary', 2, (rt, [data, encoding]) =>
    charactersTo(rt, data, encoding, false, 'characters_to_binary_int'));
  def('characters_to_list', 2, (rt, [data, encoding]) =>
    charactersTo(rt, data, encoding, true, 'characters_to_list_int'));
  def('bin_is_7bit', 1, (rt, [value]) =>
    bool(rt, is(value, BITSTRING) && value[1][1] % 8 === 0 && bytesOf(rt, value).every(byte => byte < 128)));
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
