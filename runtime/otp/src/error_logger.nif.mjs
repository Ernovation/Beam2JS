import {defineNativeModule} from '../native-module.mjs';

const implementation = defineNativeModule('error_logger', def => {
  def('warning_map', 0, rt => rt.atom('warning'));
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
