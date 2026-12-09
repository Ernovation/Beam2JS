import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as common from '../kernel_helpers.mjs';
import {measureTermDepth} from '../etf.mjs';
import {decodeDistributedPidToken, encodeDistributedPidToken} from '../../distribution.mjs';
const {PID, is, binary} = term;
const {badarg, binaryText} = common;

const implementation = defineNativeModule('beam2js_dist', def => {
  def('send', 1, (rt, [message], pid) => rt.sendDistributionApplication(pid, message));
  def('term_depth', 1, (_rt, [value]) => BigInt(measureTermDepth(value)));
  def('pid_to_token', 1, (rt, [pid]) => {
    if (!is(pid, PID)) badarg(rt);
    const token = encodeDistributedPidToken(rt, pid);
    return binary(rt, new TextEncoder().encode(token));
  });
  def('token_to_pid', 1, (rt, [token]) => {
    const encoded = binaryText(rt, token);
    try {
      return decodeDistributedPidToken(rt, encoded);
    } catch (error) {
      if (error?.name === 'ErlangError') throw error;
      return badarg(rt);
    }
  });
  def('await_registration', 1, (rt, [pid]) => {
    if (!is(pid, PID)) badarg(rt);
    return {
      type: 'async',
      run: () => rt.waitForDistributionRegistration(pid).then(() => rt.atom('ok')),
    };
  });

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
