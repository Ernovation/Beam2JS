import {defineNativeModule} from '../native-module.mjs';
import {arrayToList, charlist} from '../term.mjs';
import {badarg, environment, osText} from '../stdlib_helpers.mjs';

const implementation = defineNativeModule('os', def => {
  def('env', 0, rt => arrayToList(rt, [...environment(rt)].map(([key, value]) =>
    rt.tuple([charlist(rt, key), charlist(rt, value)]))));
  def('getenv', 1, (rt, [name]) => {
    const value = environment(rt).get(osText(rt, name));
    return value === undefined ? rt.atom('false') : charlist(rt, value);
  });
  def('putenv', 2, (rt, [name, value]) => {
    const key = osText(rt, name);
    if (!key || key.includes('=')) badarg(rt);
    environment(rt).set(key, osText(rt, value));
    return rt.atom('true');
  });
  def('unsetenv', 1, (rt, [name]) => {
    environment(rt).delete(osText(rt, name));
    return rt.atom('true');
  });
  def('getpid', 0, rt => charlist(rt, String(globalThis.process?.pid ?? 1)));
  def('perf_counter', 0, rt => rt.monotonicTime(rt.atom('native')));
  def('system_time', 0, () => BigInt(Date.now()) * 1000000n);
  def('system_time', 1, (rt, [unit]) => rt.callBif('system_time', [unit]));
  def('timestamp', 0, rt => rt.callBif('timestamp', []));
  def('set_signal', 2, rt => rt.atom('ok'));
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
