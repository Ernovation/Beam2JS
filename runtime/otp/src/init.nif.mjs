import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as common from '../kernel_helpers.mjs';
const {arrayToList, charlist} = term;
const {moduleName, load, ensureLoaded, stringList, initArguments, ok} = common;

const implementation = defineNativeModule('init', def => {
  // init
  def('get_arguments', 0, rt => arrayToList(rt, initArguments(rt).map(([flag, values]) =>
    rt.tuple([rt.atom(flag), stringList(rt, values)]))));
  def('get_argument', 1, (rt, [flag]) => {
    const values = initArguments(rt).filter(([name]) => name === moduleName(rt, flag));
    if (!values.length) return rt.atom('error');
    return rt.tuple([rt.atom('ok'), arrayToList(rt, values.map(([, list]) => stringList(rt, list)))]);
  });
  def('get_plain_arguments', 0, rt => stringList(rt, rt.plainArguments));
  def('script_name', 0, rt => charlist(rt, 'beam2js'));
  def('get_status', 0, rt => rt.tuple([rt.atom('started'), rt.atom('started')]));
  def('notify_when_started', 1, rt => rt.atom('started'));
  def('wait_until_started', 0, ok);
  def('fetch_loaded', 0, rt => arrayToList(rt, [...rt.modules.keys()].map(name =>
    rt.tuple([rt.atom(name), loadedFrom(rt, name)]))));
  def('ensure_loaded', 1, (rt, [module]) => ensureLoaded(rt, module));
  def('run_on_load_handlers', 0, ok);
  def('get_configfd', 1, rt => rt.atom('none'));
  def('set_configfd', 2, ok);
  def('archive_extension', 0, rt => charlist(rt, '.ez'));
  def('objfile_extension', 0, rt => charlist(rt, '.mjs'));
  def('code_path_choice', 0, rt => rt.atom('relaxed'));
  for (const name of ['stop', 'reboot', 'restart']) {
    def(name, 0, () => ({type: 'tail', module: 'erlang', name: 'halt', args: [0n], external: true}));
  }
  def('stop', 1, (rt, [status]) => ({type: 'tail', module: 'erlang', name: 'halt', args: [status], external: true}));

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
