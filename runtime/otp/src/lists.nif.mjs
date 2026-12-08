import {defineNativeModule} from '../native-module.mjs';
import {TUPLE, is, listToArray} from '../term.mjs';

const badarg = rt => rt.raiseError(rt.atom('badarg'));

function keyFind(rt, key, position, list) {
  if (typeof position !== 'bigint' || position < 1n) badarg(rt);
  const index = Number(position) - 1;
  const elements = listToArray(list);
  if (elements === null) badarg(rt);
  for (const element of elements) {
    if (is(element, TUPLE) && element[1].length > index &&
        rt.equalNumeric(element[1][index], key)) return element;
  }
  return null;
}

const implementation = defineNativeModule('lists', def => {
  def('reverse', 2, (rt, [list, tail]) => {
    const elements = listToArray(list);
    if (elements === null) badarg(rt);
    let result = tail;
    for (const value of elements) result = rt.cons(value, result);
    return result;
  });
  def('member', 2, (rt, [value, list]) => {
    const elements = listToArray(list);
    if (elements === null) badarg(rt);
    return rt.atom(elements.some(element => rt.equalExact(element, value)) ? 'true' : 'false');
  });
  def('keyfind', 3, (rt, args) => keyFind(rt, ...args) ?? rt.atom('false'));
  def('keymember', 3, (rt, args) => rt.atom(keyFind(rt, ...args) === null ? 'false' : 'true'));
  def('keysearch', 3, (rt, args) => {
    const found = keyFind(rt, ...args);
    return found === null ? rt.atom('false') : rt.tuple([rt.atom('value'), found]);
  });
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
