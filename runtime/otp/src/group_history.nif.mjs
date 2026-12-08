import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as common from '../kernel_helpers.mjs';
const {arrayToList} = term;
const {histories, ok} = common;

const implementation = defineNativeModule('group_history', def => {
  // No kernel_safe_sup or disk_log is booted in a browser. Keep session
  // history locally instead of waiting for that supervisor indefinitely.
  def('load', 0, rt => arrayToList(rt, histories.get(rt) ?? []));
  def('add', 1, (rt, [line]) => {
    const history = histories.get(rt) ?? [];
    history.unshift(line);
    history.length = Math.min(history.length, 1000);
    histories.set(rt, history);
    return ok(rt);
  });

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
