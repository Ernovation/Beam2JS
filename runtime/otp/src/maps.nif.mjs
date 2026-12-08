import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as common from '../erts_helpers.mjs';
const {TUPLE, is, isMap, listToArray, arrayToList} = term;
const {badarg, orderedEntries, requireMap} = common;

const atom = (rt, name) => rt.atom(name);
const implementation = defineNativeModule('maps', def => {
// --- maps ------------------------------------------------------------------------
  def('get', 2, (rt, [key, map]) => {
    requireMap(rt, map);
    const found = rt.mapGet(map, key);
    if (found === null) rt.raiseError(rt.tuple([atom(rt, 'badkey'), key]));
    return found;
  });
  def('find', 2, (rt, [key, map]) => {
    requireMap(rt, map);
    const found = rt.mapGet(map, key);
    return found === null ? atom(rt, 'error') : rt.tuple([atom(rt, 'ok'), found]);
  });
  def('is_key', 2, (rt, [key, map]) => {
    requireMap(rt, map);
    return rt.atom(rt.mapGet(map, key) === null ? 'false' : 'true');
  });
  def('keys', 1, (rt, [map]) => {
    requireMap(rt, map);
    return arrayToList(rt, orderedEntries(rt, map).map(([key]) => key));
  });
  def('values', 1, (rt, [map]) => {
    requireMap(rt, map);
    return arrayToList(rt, orderedEntries(rt, map).map(([, value]) => value));
  });
  def('from_list', 1, (rt, [list]) => {
    const items = listToArray(list);
    if (items === null) badarg(rt);
    return rt.map(items.map(item => {
      if (!is(item, TUPLE) || item[1].length !== 2) badarg(rt);
      return [item[1][0], item[1][1]];
    }));
  });
  def('from_keys', 2, (rt, [list, value]) => {
    const keys = listToArray(list);
    if (keys === null) badarg(rt);
    return rt.map(keys.map(key => [key, value]));
  });
  def('merge', 2, (rt, [left, right]) => {
    requireMap(rt, left);
    requireMap(rt, right);
    return rt.mapPut(left, rt.mapEntries(right));
  });
  def('put', 3, (rt, [key, value, map]) => {
    requireMap(rt, map);
    return rt.mapPut(map, [[key, value]]);
  });
  def('update', 3, (rt, [key, value, map]) => {
    requireMap(rt, map);
    return rt.mapUpdate(map, key, value);
  });
  def('remove', 2, (rt, [key, map]) => {
    requireMap(rt, map);
    return rt.mapRemove(map, [key]);
  });
  def('take', 2, (rt, [key, map]) => {
    requireMap(rt, map);
    const found = rt.mapGet(map, key);
    return found === null ? atom(rt, 'error') : rt.tuple([found, rt.mapRemove(map, [key])]);
  });

  });

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
