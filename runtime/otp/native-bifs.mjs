import * as unicode from './src/unicode.nif.mjs';
import * as string from './src/string.nif.mjs';
import * as io from './src/io.nif.mjs';
import * as errorLogger from './src/error_logger.nif.mjs';
import * as file from './src/file.nif.mjs';
import * as os from './src/os.nif.mjs';
import * as math from './src/math.nif.mjs';
import * as binary from './src/binary.nif.mjs';
import * as ertsInternal from './src/erts_internal.nif.mjs';
import * as atomics from './src/atomics.nif.mjs';
import * as persistentTerm from './src/persistent_term.nif.mjs';
import * as maps from './src/maps.nif.mjs';
import * as ertsDebug from './src/erts_debug.nif.mjs';
import * as ets from './src/ets.nif.mjs';
import * as re from './src/re.nif.mjs';
import * as primTty from './src/prim_tty.nif.mjs';
import * as lists from './src/lists.nif.mjs';
import * as application from './src/application.nif.mjs';
import * as groupHistory from './src/group_history.nif.mjs';
import * as init from './src/init.nif.mjs';
import * as code from './src/code.nif.mjs';
import * as beam2jsUser from './src/beam2js_user.nif.mjs';
import * as netKernel from './src/net_kernel.nif.mjs';
import * as beam2jsDist from './src/beam2js_dist.nif.mjs';
import * as primFile from './src/prim_file.nif.mjs';
import * as primBuffer from './src/prim_buffer.nif.mjs';
import * as erlPrimLoader from './src/erl_prim_loader.nif.mjs';

// Keep each Erlang module's implementation paired with its own NIF source.
export const nativeNifImplementations = [
  unicode, string, io, errorLogger, file, os, math, binary,
  ertsInternal, atomics, persistentTerm, maps, ertsDebug, ets, re, primTty, lists,
  application, groupHistory, init, code, beam2jsUser, netKernel, beam2jsDist,
  primFile, primBuffer, erlPrimLoader,
];
export const nativeNifModules = new Set([
  ...nativeNifImplementations.map(implementation => implementation.module),
  'dom', 'http', 'crypto',
]);

export function nativeBifs() {
  return nativeNifImplementations.map(implementation =>
    [implementation.module, implementation.bifs()]);
}
