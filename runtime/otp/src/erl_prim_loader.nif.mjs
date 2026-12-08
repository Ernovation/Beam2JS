import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as fileSystem from '../file_system.mjs';
const {BITSTRING, TUPLE, is, isAtom, listToArray, arrayToList, charlist, charlistText, binary} = term;
const {states, badarg, error, ok, asyncIO, state, integer, text, url, request, json, readFile, readFileBytes, handle, buffer, take, read, info, metadata, stat, overlayKey, parentKey, overlayEntry, now, overlayInfo, pathType, parentIsDirectory, overlayChildren, openWritable, writeAt, modulePath, loaderRead, makeMemoryDirectory} = fileSystem;

const implementation = defineNativeModule('erl_prim_loader', def => {
  const loader = def;
  loader('get_path', 0, rt => ok(rt, arrayToList(rt, state(rt).paths.map(path => charlist(rt, path)))));
  loader('set_path', 1, (rt, [paths]) => {
    const values = listToArray(paths) ?? badarg(rt);
    state(rt).paths = values.map(path => url(rt, path));
    return rt.atom('ok');
  });
  for (const name of ['get_file', 'read_file']) loader(name, 1, (rt, [file]) => {
    text(rt, file);
    return asyncIO(async () => {
      const {result, path} = await loaderRead(rt, file);
      if (name === 'read_file') return rt.tupleElement(result, 1) === rt.atom('ok') ? result : rt.atom('error');
      return rt.tupleElement(result, 1) === rt.atom('ok')
        ? rt.tuple([rt.atom('ok'), rt.tupleElement(result, 2), charlist(rt, path)]) : rt.atom('error');
    });
  });
  for (const [name, arity] of [['list_dir', 1], ['read_file_info', 1], ['read_link_info', 1], ['get_cwd', 0], ['get_cwd', 1]]) {
    loader(name, arity, (rt, args) => {
      if (['read_file_info', 'read_link_info'].includes(name)) args = [charlist(rt, modulePath(rt, args[0]))];
      return asyncIO(async () => {
        const result = await rt.invokeAsync('prim_file', name, args);
        return rt.tupleElement(result, 1) === rt.atom('ok') ? result : rt.atom('error');
      });
    });
  }
  loader('prim_init', 0, rt => rt.atom('http'));
  for (const [name, target, arity] of [['prim_read_file', 'read_file', 2], ['prim_list_dir', 'list_dir', 2],
    ['prim_read_file_info', 'read_file_info', 3], ['prim_get_cwd', 'get_cwd', 2]]) {
    loader(name, arity, (rt, [loaderState, file]) => {
      const args = target === 'get_cwd' ? listToArray(file) ?? badarg(rt) :
        [target === 'read_file_info' ? charlist(rt, modulePath(rt, file)) : file];
      return asyncIO(async () => rt.tuple([
        target === 'read_file' ? await readFile(rt, modulePath(rt, file)) :
          await rt.invokeAsync('prim_file', target, args), loaderState]));
    });
  }
  for (const arity of [2, 3]) loader('get_modules', arity, (rt, [names, fun, paths]) => {
    const list = listToArray(names) ?? badarg(rt);
    if (!list.every(isAtom) || !rt.isType('is_function', fun) || rt.funArity(fun) !== 3) badarg(rt);
    const roots = paths === undefined ? [rt.moduleBaseURL] :
      (listToArray(paths) ?? badarg(rt)).map(path => url(rt, path));
    return asyncIO(async () => {
      const success = [], failure = [];
      for (const name of list) {
        const {result, path} = await loaderRead(rt, charlist(rt, `${Symbol.keyFor(name)}.mjs`), roots);
        if (rt.tupleElement(result, 1) !== rt.atom('ok')) {
          failure.push(rt.tuple([name, rt.atom('nofile')]));
          continue;
        }
        let value;
        try {
          value = await rt.invokeAsync('erlang', 'apply', [
            fun, arrayToList(rt, [name, charlist(rt, path), rt.tupleElement(result, 2)])]);
        } catch (cause) {
          if (!cause.erlangClass) throw cause;
          value = rt.tuple([rt.atom('error'), rt.tuple([rt.atom('crash'), cause.reason])]);
        }
        const values = is(value, TUPLE) ? value[1] : [];
        if (values.length !== 2 || ![rt.atom('ok'), rt.atom('error')].includes(values[0])) {
          failure.push(rt.tuple([name, rt.atom('bad_return')]));
        } else {
          (values[0] === rt.atom('ok') ? success : failure).push(rt.tuple([name, values[1]]));
        }
      }
      return ok(rt, rt.tuple([arrayToList(rt, success), arrayToList(rt, failure)]));
    });
  });
  loader('purge_archive_cache', 0, rt => rt.atom('ok'));
  loader('is_basename', 1, (rt, [file]) => rt.atom(/[\\/]/.test(text(rt, file)) ? 'false' : 'true'));
  loader('set_primary_archive', 4, rt => error(rt, 'enotsup'));
});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
