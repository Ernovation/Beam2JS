import {defineNativeModule} from '../native-module.mjs';
import {charlist, charlistText, parseFloatPrefix} from '../term.mjs';
import {badarg} from '../stdlib_helpers.mjs';

const implementation = defineNativeModule('string', def => {
  def('list_to_float', 1, (rt, [list]) => {
    const text = charlistText(list);
    if (text === null) badarg(rt);
    const parsed = parseFloatPrefix(text);
    if (!parsed) return rt.tuple([rt.atom('error'), rt.atom('no_float')]);
    return rt.tuple([rt.float(parsed.value), charlist(rt, text.slice(parsed.length))]);
  });
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
