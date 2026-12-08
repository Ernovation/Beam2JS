import {defineNativeModule} from '../native-module.mjs';
import {erf, erfc, mathNumber, mathResult} from '../stdlib_helpers.mjs';

const implementation = defineNativeModule('math', def => {
  const unary = {
    acos: Math.acos, acosh: Math.acosh, asin: Math.asin, asinh: Math.asinh, atan: Math.atan, atanh: Math.atanh,
    ceil: Math.ceil, cos: Math.cos, cosh: Math.cosh, erf, erfc, exp: Math.exp, floor: Math.floor, log: Math.log,
    log2: Math.log2, log10: Math.log10, sin: Math.sin, sinh: Math.sinh, sqrt: Math.sqrt, tan: Math.tan,
    tanh: Math.tanh,
  };
  for (const [name, fn] of Object.entries(unary)) {
    def(name, 1, (rt, [value]) => mathResult(rt, fn(mathNumber(rt, value))));
  }
  def('atan2', 2, (rt, [y, x]) => mathResult(rt, Math.atan2(mathNumber(rt, y), mathNumber(rt, x))));
  def('pow', 2, (rt, [x, y]) => mathResult(rt, Math.pow(mathNumber(rt, x), mathNumber(rt, y))));
  def('fmod', 2, (rt, [x, y]) => mathResult(rt, mathNumber(rt, x) % mathNumber(rt, y)));
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
