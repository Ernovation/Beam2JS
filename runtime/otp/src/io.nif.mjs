import {defineNativeModule} from '../native-module.mjs';

const implementation = defineNativeModule('io', def => {
  def('printable_range', 0, rt => rt.atom('latin1'));
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
