import {defineNativeModule} from '../native-module.mjs';
import {BITSTRING, CONS, NIL, arrayToList, binary, iolistBytes, is, listToArray} from '../term.mjs';
import {
  badarg, bytesOf, commonAffix, decodeUnsigned, encodeUnsigned, match, matches, part, patternList, split,
} from '../stdlib_helpers.mjs';

const implementation = defineNativeModule('binary', def => {
  def('at', 2, (rt, [subject, position]) => {
    const bytes = bytesOf(rt, subject);
    if (typeof position !== 'bigint' || position < 0n || position >= BigInt(bytes.length)) badarg(rt);
    return BigInt(bytes[Number(position)]);
  });
  def('compile_pattern', 1, (rt, [pattern]) =>
    rt.tuple([rt.atom('beam2js_cp'), arrayToList(rt, patternList(rt, pattern).map(bytes => binary(rt, bytes)))]));
  def('copy', 1, (rt, [subject]) => binary(rt, bytesOf(rt, subject).slice()));
  def('copy', 2, (rt, [subject, count]) => {
    const bytes = bytesOf(rt, subject);
    if (typeof count !== 'bigint' || count < 0n) badarg(rt);
    const out = new Uint8Array(bytes.length * Number(count));
    for (let i = 0; i < Number(count); i++) out.set(bytes, i * bytes.length);
    return binary(rt, out);
  });
  def('decode_unsigned', 1, (rt, [value]) => decodeUnsigned(rt, value, rt.atom('big')));
  def('decode_unsigned', 2, (rt, [value, endian]) => decodeUnsigned(rt, value, endian));
  def('encode_unsigned', 1, (rt, [value]) => encodeUnsigned(rt, value, rt.atom('big')));
  def('encode_unsigned', 2, (rt, [value, endian]) => encodeUnsigned(rt, value, endian));
  def('first', 1, (rt, [subject]) => {
    const bytes = bytesOf(rt, subject);
    if (!bytes.length) badarg(rt);
    return BigInt(bytes[0]);
  });
  def('last', 1, (rt, [subject]) => {
    const bytes = bytesOf(rt, subject);
    if (!bytes.length) badarg(rt);
    return BigInt(bytes[bytes.length - 1]);
  });
  def('list_to_bin', 1, (rt, [list]) => {
    if (!is(list, CONS) && !is(list, NIL)) badarg(rt);
    const bytes = iolistBytes(list);
    if (bytes === null) badarg(rt);
    return binary(rt, bytes);
  });
  def('longest_common_prefix', 1, (rt, [list]) => commonAffix(rt, list, false));
  def('longest_common_suffix', 1, (rt, [list]) => commonAffix(rt, list, true));
  def('match', 2, (rt, [subject, pattern]) => match(rt, subject, pattern, rt.nil()));
  def('match', 3, (rt, [subject, pattern, options]) => match(rt, subject, pattern, options));
  def('matches', 2, (rt, [subject, pattern]) => matches(rt, subject, pattern, rt.nil()));
  def('matches', 3, (rt, [subject, pattern, options]) => matches(rt, subject, pattern, options));
  def('part', 2, (rt, [subject, range]) => part(rt, subject, range));
  def('part', 3, (rt, [subject, position, length]) => part(rt, subject, rt.tuple([position, length])));
  def('referenced_byte_size', 1, (rt, [subject]) => BigInt(bytesOf(rt, subject).length));
  def('split', 2, (rt, [subject, pattern]) => split(rt, subject, pattern, rt.nil()));
  def('split', 3, (rt, [subject, pattern, options]) => split(rt, subject, pattern, options));
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
