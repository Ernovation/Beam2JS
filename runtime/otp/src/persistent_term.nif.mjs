import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as common from '../erts_helpers.mjs';
const {arrayToList, termKey} = term;
const {badarg, runtimeState} = common;

const atom = (rt, name) => rt.atom(name);
const implementation = defineNativeModule('persistent_term', def => {
// --- persistent_term -------------------------------------------------------------
  const terms = rt => runtimeState(rt).persistent;
  def('get', 0, rt =>
    arrayToList(rt, [...terms(rt).values()].map(([key, value]) => rt.tuple([key, value]))));
  def('get', 1, (rt, [key]) => terms(rt).get(termKey(key))?.[1] ?? badarg(rt));
  def('get', 2, (rt, [key, fallback]) => terms(rt).get(termKey(key))?.[1] ?? fallback);
  def('put', 2, (rt, [key, value]) => {
    terms(rt).set(termKey(key), [key, value]);
    return atom(rt, 'ok');
  });
  def('put_new', 2, (rt, [key, value]) => {
    const found = terms(rt).get(termKey(key));
    if (found && !rt.equalExact(found[1], value)) badarg(rt);
    if (!found) terms(rt).set(termKey(key), [key, value]);
    return atom(rt, 'ok');
  });
  def('erase', 1, (rt, [key]) => rt.atom(terms(rt).delete(termKey(key)) ? 'true' : 'false'));
  def('info', 0, rt => {
    return rt.map([[atom(rt, 'count'), BigInt(terms(rt).size)], [atom(rt, 'memory'), BigInt(terms(rt).size) * 64n]]);
  });

  });

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
