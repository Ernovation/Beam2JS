import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as common from '../kernel_helpers.mjs';
const {isAtom, arrayToList, charlist} = term;
const {moduleName, environment, badarg, ok} = common;

const implementation = defineNativeModule('application', def => {
  const envKey = (rt, app, key) => {
    moduleName(rt, app); moduleName(rt, key);
    return JSON.stringify([Symbol.keyFor(app), Symbol.keyFor(key)]);
  };
  def('get_env', 2, (rt, [app, key]) => {
    const value = environment(rt).get(envKey(rt, app, key));
    return value === undefined ? rt.atom('undefined') : rt.tuple([rt.atom('ok'), value]);
  });
  def('get_env', 3, (rt, [app, key, fallback]) =>
    environment(rt).get(envKey(rt, app, key)) ?? fallback);
  for (const arity of [3, 4]) def('set_env', arity, (rt, [app, key, value]) => {
    environment(rt).set(envKey(rt, app, key), value);
    return ok(rt);
  });
  for (const arity of [2, 3]) def('unset_env', arity, (rt, [app, key]) => {
    environment(rt).delete(envKey(rt, app, key));
    return ok(rt);
  });
  // No application controller is booted: kernel and stdlib count as running,
  // and other applications behave as if their .app file were missing.
  const running = ['kernel', 'stdlib'];
  // Without application descriptors, the browser runtime cannot resolve module ownership.
  def('get_application', 1, (rt, [module]) => {
    moduleName(rt, module);
    return rt.atom('undefined');
  });
  const appInfo = rt => arrayToList(rt, running.map(app =>
    rt.tuple([rt.atom(app), charlist(rt, app), charlist(rt, '')])));
  const missingApp = (rt, app) => rt.tuple([charlist(rt, 'no such file or directory'),
    charlist(rt, `${moduleName(rt, app)}.app`)]);
  for (const name of ['start', 'ensure_started']) for (const arity of [1, 2]) {
    def(name, arity, (rt, [app]) => {
      if (!running.includes(moduleName(rt, app))) return rt.tuple([rt.atom('error'), missingApp(rt, app)]);
      return name === 'start' ? rt.tuple([rt.atom('error'), rt.tuple([rt.atom('already_started'), app])]) : ok(rt);
    });
  }
  for (const arity of [1, 2, 3]) def('ensure_all_started', arity, (rt, [apps]) => {
    for (const app of rt.isType('is_list', apps) ? listToArray(apps) : [apps]) {
      if (!running.includes(moduleName(rt, app))) {
        return rt.tuple([rt.atom('error'), rt.tuple([app, missingApp(rt, app)])]);
      }
    }
    return rt.tuple([rt.atom('ok'), arrayToList(rt, [])]);
  });
  def('stop', 1, (rt, [app]) => {
    moduleName(rt, app);
    return rt.tuple([rt.atom('error'), rt.tuple([rt.atom('not_started'), app])]);
  });
  def('loaded_applications', 0, appInfo);
  def('which_applications', 0, appInfo);
  def('which_applications', 1, appInfo);

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
