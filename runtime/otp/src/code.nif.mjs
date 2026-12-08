import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as common from '../kernel_helpers.mjs';
import {readFileBytes} from '../file_system.mjs';
const {BITSTRING, is, isAtom, listToArray, arrayToList, bool, charlist, charlistText, binary} = term;
const {badarg, ok, moduleName, loadedFrom, isLoaded, load, ensureLoaded} = common;

const implementation = defineNativeModule('code', def => {
  // code
  def('ensure_loaded', 1, (rt, [module]) => ensureLoaded(rt, module));
  def('load_file', 1, (rt, [module]) => ensureLoaded(rt, module));
  def('ensure_modules_loaded', 1, (rt, [list]) => {
    const names = (listToArray(list) ?? badarg(rt)).map(term => moduleName(rt, term));
    return load(names, (rt, failed) => failed.length
      ? rt.tuple([rt.atom('error'), arrayToList(rt, failed.map(name =>
        rt.tuple([rt.atom(name), rt.atom('nofile')])))])
      : rt.atom('ok'));
  });
  def('is_loaded', 1, (rt, [module]) => {
    const name = moduleName(rt, module);
    return isLoaded(rt, name) ? rt.tuple([rt.atom('file'), loadedFrom(rt, name)]) : rt.atom('false');
  });
  def('which', 1, (rt, [module]) => {
    const name = moduleName(rt, module);
    return load([name], (rt, failed) => failed.length ? rt.atom('non_existing') : loadedFrom(rt, name));
  });
  def('all_loaded', 0, rt => arrayToList(rt, ['erlang', ...rt.modules.keys()].map(name =>
    rt.tuple([rt.atom(name), loadedFrom(rt, name)]))));
  def('all_available', 0, rt => arrayToList(rt, ['erlang', ...rt.modules.keys()].map(name =>
    rt.tuple([charlist(rt, name), loadedFrom(rt, name), rt.atom('true')]))));
  def('get_mode', 0, rt => rt.atom('interactive'));
  def('get_path', 0, rt => arrayToList(rt, [charlist(rt, rt.moduleBaseURL)]));
  for (const [name, arity] of [['set_path', 1], ['set_path', 2], ['add_paths', 1], ['add_paths', 2],
    ['add_pathsa', 1], ['add_pathsa', 2], ['add_pathsz', 1], ['add_pathsz', 2]]) def(name, arity, ok);
  for (const [name, arity] of [['add_path', 1], ['add_path', 2], ['add_patha', 1], ['add_patha', 2],
    ['add_pathz', 1], ['add_pathz', 2]]) def(name, arity, rt => rt.atom('true'));
  def('del_path', 1, rt => rt.atom('false'));
  def('root_dir', 0, rt => charlist(rt, '/'));
  def('lib_dir', 0, rt => charlist(rt, '/lib'));
  def('lib_dir', 1, (rt, [app]) => {
    moduleName(rt, app);
    return rt.tuple([rt.atom('error'), rt.atom('bad_name')]);
  });
  def('priv_dir', 1, (rt, [app]) => {
    moduleName(rt, app);
    return rt.tuple([rt.atom('error'), rt.atom('bad_name')]);
  });
  def('objfile_extension', 0, rt => charlist(rt, '.mjs'));
  def('where_is_file', 1, (rt, [file]) => {
    if (charlistText(file) === null) badarg(rt);
    return rt.atom('non_existing');
  });
  def('get_object_code', 1, rt => rt.atom('error'));
  // Loads File.beam (for example written by compile:file to the in-memory
  // file system) through the self-hosted compiler.
  const loadAbs = (rt, file, module) => {
    const path = isAtom(file) ? Symbol.keyFor(file) : charlistText(file);
    if (path === null || path === undefined || (module !== undefined && !isAtom(module))) badarg(rt);
    const name = module === undefined ? path.slice(path.lastIndexOf('/') + 1) : moduleName(rt, module);
    return {type: 'async', run: async () => {
      const bytes = await readFileBytes(rt, charlist(rt, path + '.beam'));
      if (typeof bytes === 'string') return rt.tuple([rt.atom('error'), rt.atom('nofile')]);
      const reason = await rt.loadBinary(name, binary(rt, bytes));
      return reason === null ? rt.tuple([rt.atom('module'), rt.atom(name)])
        : rt.tuple([rt.atom('error'), rt.atom(reason)]);
    }};
  };
  def('load_abs', 1, (rt, [file]) => loadAbs(rt, file));
  def('load_abs', 2, (rt, [file, module]) => loadAbs(rt, file, module));
  def('load_binary', 3, (rt, [module, file, beam]) => {
    if (!isAtom(module) || (!isAtom(file) && charlistText(file) === null) || !is(beam, BITSTRING) || beam[1][1] % 8 !== 0) badarg(rt);
    const name = moduleName(rt, module);
    return {type: 'async', run: async () => {
      const reason = await rt.loadBinary(name, beam);
      return reason === null ? rt.tuple([rt.atom('module'), module]) : rt.tuple([rt.atom('error'), rt.atom(reason)]);
    }};
  });
  def('get_doc', 1, rt => rt.tuple([rt.atom('error'), rt.atom('missing')]));
  def('get_doc', 2, rt => rt.tuple([rt.atom('error'), rt.atom('missing')]));
  def('modified_modules', 0, rt => rt.nil());
  def('is_sticky', 1, rt => rt.atom('false'));
  def('stick_mod', 1, rt => rt.atom('true'));
  def('unstick_mod', 1, rt => rt.atom('true'));
  def('purge', 1, (rt, [module]) => { moduleName(rt, module); return rt.atom('false'); });
  def('soft_purge', 1, (rt, [module]) => { moduleName(rt, module); return rt.atom('true'); });
  def('delete', 1, (rt, [module]) => bool(rt, rt.deleteModule(moduleName(rt, module))));
  def('module_status', 1, (rt, [module]) =>
    rt.atom(isLoaded(rt, moduleName(rt, module)) ? 'loaded' : 'not_loaded'));
  def('coverage_support', 0, rt => rt.atom('false'));
  def('get_coverage_mode', 0, rt => rt.atom('none'));
  def('get_coverage_mode', 1, rt => rt.atom('none'));
  def('set_coverage_mode', 1, rt => rt.atom('none'));
  for (const [name, arity] of [['get_coverage', 2], ['reset_coverage', 1]]) def(name, arity, rt => badarg(rt));
  def('get_debug_info', 1, rt => rt.atom('none'));

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
