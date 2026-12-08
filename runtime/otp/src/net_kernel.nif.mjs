import {defineNativeModule} from '../native-module.mjs';


const implementation = defineNativeModule('net_kernel', def => {
  // net_kernel: a node that is not distributed.
  def('dflag_unicode_io', 1, rt => rt.atom('true'));
  def('get_state', 0, rt => rt.map([[rt.atom('started'), rt.atom('no')]]));
  def('get_net_ticktime', 0, rt => rt.atom('ignored'));
  def('nodename', 0, rt => rt.atom('ignored'));
  def('stop', 0, rt => rt.tuple([rt.atom('error'), rt.atom('not_allowed')]));

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
