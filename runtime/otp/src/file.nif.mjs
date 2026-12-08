import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as fileSystem from '../file_system.mjs';
const {BITSTRING, TUPLE, is, isAtom, listToArray, arrayToList, charlist, charlistText, binary} = term;
const {states, badarg, error, ok, asyncIO, state, integer, text, url, request, json, readFile, readFileBytes, handle, buffer, take, read, info, metadata, stat, overlayKey, parentKey, overlayEntry, now, overlayInfo, pathType, parentIsDirectory, overlayChildren, openWritable, writeAt, modulePath, loaderRead, makeMemoryDirectory} = fileSystem;

const implementation = defineNativeModule('file', def => {
  def('native_name_encoding', 0, rt => rt.atom('utf8'));
  for (const [name, arity] of [['read_file', 1], ['read_file_info', 1], ['read_file_info', 2],
    ['read_link_info', 1], ['read_link_info', 2], ['get_cwd', 0], ['get_cwd', 1], ['set_cwd', 1],
    ['list_dir', 1], ['list_dir_all', 1], ['write_file', 2], ['delete', 1], ['make_dir', 1], ['del_dir', 1],
    ['read_link', 1], ['read_link_all', 1], ['altname', 1], ['rename', 2], ['make_link', 2], ['make_symlink', 2],
    ['write_file_info', 2], ['write_file_info', 3]]) {
    def(name, arity, (rt, args) => {
      if (name === 'read_file_info' && is(args[0], TUPLE) && args[0][1].length === 3 &&
          args[0][1][0] === rt.atom('file_descriptor') && isAtom(args[0][1][1])) {
        return {type: 'tail', module: Symbol.keyFor(args[0][1][1]), name: 'read_handle_info', args, external: true};
      }
      return {type: 'tail', module: 'prim_file', name, args, external: true};
    });
  }
  def('delete', 2, (rt, [name]) => ({type: 'tail', module: 'prim_file', name: 'delete', args: [name], external: true}));
  def('open', 2, (rt, [name, modes], pid) => {
    const flags = listToArray(modes);
    if (!flags) return error(rt, 'badarg');
    return flags.includes(rt.atom('raw'))
      ? {type: 'tail', module: 'raw_file_io', name: 'open', args: [name, modes], external: true}
      : {type: 'tail', module: 'file_io_server', name: 'start', args: [pid, name, modes], external: true};
  });
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
