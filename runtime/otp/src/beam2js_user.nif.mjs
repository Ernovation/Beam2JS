import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import {badarg} from '../kernel_helpers.mjs';
const {BITSTRING, is} = term;

const implementation = defineNativeModule('beam2js_user', def => {
  // The default user IO server (runtime/otp/src/beam2js_user.erl).
  def('write', 1, (rt, [data]) => {
    if (!is(data, BITSTRING) || data[1][1] % 8 !== 0) badarg(rt);
    rt.writeStdout(new TextDecoder().decode(data[1][0]));
    return rt.atom('ok');
  });

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
