import {erlangBifs, existingAtoms} from './otp/erlang.mjs';
import {stdlibBifs} from './otp/stdlib.mjs';
import {etsBifs} from './otp/ets.mjs';
import {ertsBifs} from './otp/erts.mjs';
import {kernelBifs, nativeModules} from './otp/kernel.mjs';
import {reBifs} from './otp/re.mjs';
import {fileBifs} from './otp/file.mjs';
import {ttyBifs} from './otp/tty.mjs';
import {DistributionConnection} from './distribution.mjs';
import {
  compareExact, MAX_INTEGER_BITS, makePidId, pidNodeId, pidSerial,
} from './otp/term.mjs';

const CONS = 1;
const FLOAT = 2;
const TUPLE = 3;
const BITSTRING = 4;
const HOST_HANDLE = 5;
const PID = 6;
const REFERENCE = 7;
const MAP = 8;
const FUN = 9;
const NIL = 10;

function tagged(tag) {
  return {
    has: value => Array.isArray(value) && value[0] === tag,
    get: value => Array.isArray(value) && value[0] === tag ? value[1] : undefined,
  };
}

const floats = tagged(FLOAT);
const tuples = tagged(TUPLE);
const bitstrings = tagged(BITSTRING);
const hostHandles = tagged(HOST_HANDLE);
const pids = tagged(PID);
const references = tagged(REFERENCE);
const maps = tagged(MAP);
const funs = tagged(FUN);
let nextFunId = 0n;
let nextHostHandleId = 0n;
let nextPidId = 0n;
let nextReferenceId = 0n;
let nextRuntimeId = 1n;
const MAX_DISTRIBUTED_ATOMS = 1048576;
function createRuntimeId() {
  const crypto = globalThis.crypto;
  if (crypto?.getRandomValues) {
    const words = crypto.getRandomValues(new Uint32Array(4));
    const id = (BigInt(words[0]) << 96n) | (BigInt(words[1]) << 64n) |
      (BigInt(words[2]) << 32n) | BigInt(words[3]);
    if (id !== 0n) return id;
  }
  return nextRuntimeId++;
}
const nil = Object.freeze([NIL, null]);
const externalFuns = new Map();
const processInfoItems = new Set([
  'registered_name', 'current_function', 'initial_call', 'status', 'messages', 'message_queue_len',
  'links', 'monitors', 'monitored_by', 'dictionary', 'trap_exit', 'error_handler', 'heap_size',
  'stack_size', 'memory', 'garbage_collection', 'group_leader', 'reductions', 'priority',
  'trace', 'binary', 'sequential_trace_token', 'catchlevel', 'backtrace', 'last_calls',
  'total_heap_size', 'suspending', 'min_heap_size', 'min_bin_vheap_size', 'max_heap_size',
  'current_location', 'current_stacktrace', 'message_queue_data', 'garbage_collection_info',
  'magic_ref', 'fullsweep_after', 'parent', 'async_dist', 'label', 'priority_messages',
]);
const callableBifs = new Map([
  'is_integer', 'is_number', 'is_atom', 'is_boolean', 'is_float',
  'is_list', 'is_tuple', 'is_binary', 'is_bitstring', 'is_pid', 'is_reference', 'is_map', 'is_function',
].map(name => [JSON.stringify([name, 1]), {
  exported: true,
  run: (rt, args) => ({type: 'return', value: rt.atom(rt.isType(name, args[0]) ? 'true' : 'false')}),
}]));
callableBifs.set(JSON.stringify(['load_nif', 2]), {
  exported: true,
  run: (rt, [name, info]) => ({type: 'load_nif', name, info}),
});
for (const arity of [1, 2]) {
  callableBifs.set(JSON.stringify(['nif_error', arity]), {
    exported: true,
    run: (rt, [reason]) => rt.raiseError(reason),
  });
}
callableBifs.set(JSON.stringify(['map_size', 1]), {
  exported: true,
  run: (rt, [value]) => {
    if (!rt.isType('is_map', value)) rt.raiseError(rt.tuple([rt.atom('badmap'), value]));
    return {type: 'return', value: rt.mapSize(value)};
  },
});
callableBifs.set(JSON.stringify(['is_map_key', 2]), {
  exported: true,
  run: (rt, [key, value]) => {
    if (!rt.isType('is_map', value)) rt.raiseError(rt.tuple([rt.atom('badmap'), value]));
    return {type: 'return', value: rt.atom(rt.mapGet(value, key) !== null ? 'true' : 'false')};
  },
});
callableBifs.set(JSON.stringify(['map_get', 2]), {
  exported: true,
  run: (rt, [key, value]) => {
    if (!rt.isType('is_map', value)) rt.raiseError(rt.tuple([rt.atom('badmap'), value]));
    const found = rt.mapGet(value, key);
    if (found === null) rt.raiseError(rt.tuple([rt.atom('badkey'), key]));
    return {type: 'return', value: found};
  },
});
callableBifs.set(JSON.stringify(['atom_to_list', 1]), {
  exported: true,
  run: (rt, [value]) => {
    if (!isAtom(value)) rt.raiseError(rt.atom('badarg'));
    const characters = Array.from(Symbol.keyFor(value), character => BigInt(character.codePointAt(0)));
    let result = nil;
    for (let i = characters.length - 1; i >= 0; i--) {
      result = rt.cons(characters[i], result);
    }
    return {type: 'return', value: result};
  },
});
callableBifs.set(JSON.stringify(['atom_to_binary', 2]), {
  exported: true,
  run: (rt, [value, encoding]) => {
    if (!isAtom(value) || !isAtom(encoding)) rt.raiseError(rt.atom('badarg'));
    const name = Symbol.keyFor(value);
    const format = Symbol.keyFor(encoding);
    let bytes;
    if (format === 'utf8' || format === 'unicode') {
      bytes = new TextEncoder().encode(name);
    } else if (format === 'latin1') {
      bytes = Array.from(name, character => character.codePointAt(0));
      if (bytes.some(byte => byte > 255)) rt.raiseError(rt.atom('badarg'));
    } else {
      rt.raiseError(rt.atom('badarg'));
    }
    return {type: 'return', value: rt.bitstring(bytes, bytes.length * 8)};
  },
});
callableBifs.set(JSON.stringify(['binary_to_atom', 2]), {
  exported: true,
  run: (rt, [value, encoding]) => {
    if (!bitstrings.has(value) || bitstrings.get(value)[1] % 8 !== 0 || !isAtom(encoding)) {
      rt.raiseError(rt.atom('badarg'));
    }
    const [bytes] = bitstrings.get(value);
    const format = Symbol.keyFor(encoding);
    let name;
    if (format === 'utf8' || format === 'unicode') {
      try {
        name = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
      } catch {
        rt.raiseError(rt.atom('badarg'));
      }
    } else if (format === 'latin1') {
      name = String.fromCharCode(...bytes);
    } else {
      rt.raiseError(rt.atom('badarg'));
    }
    return {type: 'return', value: rt.atom(name)};
  },
});
for (const [name, compare] of [
  ['=:=', (rt, left, right) => rt.equalExact(left, right)],
  ['=/=', (rt, left, right) => !rt.equalExact(left, right)],
  ['==', (rt, left, right) => rt.equalNumeric(left, right)],
  ['/=', (rt, left, right) => !rt.equalNumeric(left, right)],
  ['<', (rt, left, right) => rt.compare(left, right) < 0],
  ['=<', (rt, left, right) => rt.compare(left, right) <= 0],
  ['>', (rt, left, right) => rt.compare(left, right) > 0],
  ['>=', (rt, left, right) => rt.compare(left, right) >= 0],
]) {
  callableBifs.set(JSON.stringify([name, 2]), {
    exported: true,
    run: (rt, [left, right]) => ({type: 'return', value: rt.atom(compare(rt, left, right) ? 'true' : 'false')}),
  });
}
for (const [name, arity, operation] of [
  ['not', 1, (truth, left) => left !== truth],
  ['and', 2, (truth, left, right) => left === truth && right === truth],
  ['or', 2, (truth, left, right) => left === truth || right === truth],
  ['xor', 2, (truth, left, right) => left !== right],
]) {
  callableBifs.set(JSON.stringify([name, arity]), {
    exported: true,
    run: (rt, args) => {
      if (args.some(value => !rt.isType('is_boolean', value))) rt.raiseError(rt.atom('badarg'));
      const result = operation(rt.atom('true'), ...args);
      return {type: 'return', value: rt.atom(result ? 'true' : 'false')};
    },
  });
}
for (const arity of [1, 2, 3]) {
  callableBifs.set(JSON.stringify(['error', arity]), {
    exported: true,
    run: (rt, args) => rt.raiseErrorWithArgs(...args),
  });
}
callableBifs.set(JSON.stringify(['exit', 1]), {
  exported: true,
  run: (rt, [reason]) => rt.raiseException('exit', reason),
});
callableBifs.set(JSON.stringify(['exit', 2]), {
  exported: true,
  run: (rt, [pid, reason]) => ({type: 'exit_signal', pid, reason}),
});
callableBifs.set(JSON.stringify(['raise', 2]), {
  exported: true,
  run: (rt, [erlangClass, reason]) => {
    if (!isAtom(erlangClass)) rt.raiseError(rt.atom('badarg'));
    rt.raiseException(erlangClass, reason);
  },
});
function normalizeStacktrace(rt, stack) {
  const frames = [];
  let rest = stack;
  while (Array.isArray(rest) && rest[0] === CONS) {
    const [frame, tail] = rest[1];
    const elements = tuples.get(frame);
    if (!elements) return null;
    let location = nil;
    let entry = frame;
    if (elements.length === 2 && termType(elements[0]) === 'fun') {
      entry = rt.tuple([...elements, nil]);
    } else if (elements.length === 3 && termType(elements[0]) === 'fun') {
      location = elements[2];
    } else if (elements.length === 3 && isAtom(elements[0]) && isAtom(elements[1])) {
      entry = rt.tuple([...elements, nil]);
    } else if (elements.length === 4 && isAtom(elements[0]) && isAtom(elements[1])) {
      location = elements[3];
    } else {
      return null;
    }
    if (location !== nil && !(Array.isArray(location) && location[0] === CONS)) return null;
    frames.push(entry);
    rest = tail;
  }
  if (rest !== nil) return null;
  let result = nil;
  for (let i = frames.length - 1; i >= 0; i--) result = rt.cons(frames[i], result);
  return result;
}
callableBifs.set(JSON.stringify(['raise', 3]), {
  exported: true,
  // Like BEAM, an invalid class or stacktrace makes raise/3 return badarg.
  run: (rt, [erlangClass, reason, stack]) => {
    const normalized = ['error', 'exit', 'throw'].includes(isAtom(erlangClass) ? Symbol.keyFor(erlangClass) : undefined)
      ? normalizeStacktrace(rt, stack) : null;
    if (normalized === null) return {type: 'return', value: rt.atom('badarg')};
    rt.raiseException(erlangClass, reason, rt.truncateStacktrace(normalized));
  },
});
callableBifs.set(JSON.stringify(['throw', 1]), {
  exported: true,
  run: (rt, [reason]) => rt.raiseException('throw', reason),
});
callableBifs.set(JSON.stringify(['self', 0]), {
  exported: true,
  run: (rt, args, state, budget, pid) => ({type: 'return', value: pid}),
});
callableBifs.set(JSON.stringify(['process_flag', 2]), {
  exported: true,
  run: (rt, [flag, value]) => ({type: 'process_flag', flag, value}),
});
callableBifs.set(JSON.stringify(['link', 1]), {
  exported: true,
  run: (rt, [pid]) => ({type: 'link', pid}),
});
callableBifs.set(JSON.stringify(['unlink', 1]), {
  exported: true,
  run: (rt, [pid]) => ({type: 'unlink', pid}),
});
callableBifs.set(JSON.stringify(['monitor', 2]), {
  exported: true,
  run: (rt, [kind, target]) => ({type: 'monitor', kind, target}),
});
callableBifs.set(JSON.stringify(['demonitor', 1]), {
  exported: true,
  run: (rt, [reference]) => ({type: 'demonitor', reference, flush: false}),
});
callableBifs.set(JSON.stringify(['demonitor', 2]), {
  exported: true,
  run: (rt, [reference, options]) => ({type: 'demonitor', reference, options}),
});
callableBifs.set(JSON.stringify(['make_ref', 0]), {
  exported: true,
  run: rt => ({type: 'return', value: rt.makeRef()}),
});
callableBifs.set(JSON.stringify(['monotonic_time', 0]), {
  exported: true,
  run: rt => ({type: 'return', value: rt.monotonicTime(rt.atom('native'))}),
});
callableBifs.set(JSON.stringify(['monotonic_time', 1]), {
  exported: true,
  run: (rt, [unit]) => ({type: 'return', value: rt.monotonicTime(unit)}),
});
callableBifs.set(JSON.stringify(['is_process_alive', 1]), {
  exported: true,
  run: (rt, args) => ({type: 'return', value: rt.atom(rt.isProcessAlive(args[0]) ? 'true' : 'false')}),
});
callableBifs.set(JSON.stringify(['process_info', 2]), {
  exported: true,
  run: (rt, [pid, items]) => ({type: 'return', value: rt.processInfo(pid, items)}),
});
for (const [name, options] of [
  ['spawn', {}], ['spawn_link', {link: true}], ['spawn_monitor', {monitor: true}],
]) {
  callableBifs.set(JSON.stringify([name, 1]), {
    exported: true,
    run: (rt, [fun]) => ({type: 'spawn', fun, ...options}),
  });
  callableBifs.set(JSON.stringify([name, 3]), {
    exported: true,
    run: (rt, args) => ({type: 'spawn', args, ...options}),
  });
}
callableBifs.set(JSON.stringify(['apply', 2]), {
  exported: true,
  run: (rt, [fun, list]) => {
    if (!isCons(list) && list !== nil) rt.raiseError(rt.atom('badarg'));
    const args = [];
    let cursor = list;
    while (isCons(cursor)) {
      const [head, tail] = consValue(cursor);
      args.push(head);
      cursor = tail;
    }
    if (cursor !== nil) rt.raiseError(rt.atom('badarg'));
    if (!funs.has(fun)) rt.raiseError(rt.tuple([rt.atom('badfun'), fun]));
    rt.funCallArgs(fun, args);
    return {type: 'tail_fun', fun, args, module: rt.funValue(fun).module, name: rt.funValue(fun).name};
  },
});
callableBifs.set(JSON.stringify(['apply', 3]), {
  exported: true,
  run: (rt, [module, name, list]) => {
    if (!isAtom(module) || !isAtom(name)) rt.raiseError(rt.atom('badarg'));
    const args = [];
    while (isCons(list)) {
      const [head, tail] = consValue(list);
      args.push(head);
      list = tail;
      if (args.length > 255) throw new Error('unsupported function arity: more than 255');
    }
    if (list !== nil) rt.raiseError(rt.atom('badarg'));
    return {
      type: 'tail', module: Symbol.keyFor(module), name: Symbol.keyFor(name),
      args, external: true,
    };
  },
});
callableBifs.set(JSON.stringify(['get_module_info', 1]), {
  exported: true,
  run: (rt, [module]) => {
    if (!isAtom(module)) rt.raiseError(rt.atom('badarg'));
    return {type: 'module_info', module: Symbol.keyFor(module), arity: 0, args: []};
  },
});
callableBifs.set(JSON.stringify(['get_module_info', 2]), {
  exported: true,
  run: (rt, [module, key]) => {
    if (!isAtom(module)) rt.raiseError(rt.atom('badarg'));
    return {type: 'module_info', module: Symbol.keyFor(module), arity: 1, args: [key]};
  },
});
for (const [name, arity] of [
  ['alias', 0], ['alias', 1], ['unalias', 1], ['monitor', 3], ['group_leader', 0], ['group_leader', 2],
  ['process_info', 1], ['processes', 0], ['send', 3], ['spawn', 2], ['spawn', 4], ['spawn_link', 2],
  ['spawn_link', 4], ['spawn_monitor', 2], ['spawn_monitor', 4], ['spawn_opt', 2], ['spawn_opt', 3],
  ['spawn_opt', 4], ['spawn_opt', 5], ['hibernate', 3], ['statistics', 1], ['halt', 0], ['halt', 1],
  ['halt', 2], ['process_display', 2], ['suspend_process', 1], ['suspend_process', 2], ['resume_process', 1],
  ['process_flag', 3],
]) {
  callableBifs.set(JSON.stringify([name, arity]), {
    exported: true,
    run: (rt, args) => ({type: 'process_op', op: `${name}/${arity}`, args}),
  });
}
callableBifs.set(JSON.stringify(['register', 2]), {
  exported: true,
  run: (rt, args) => ({type: 'return', value: rt.registerProcess(...args)}),
});
callableBifs.set(JSON.stringify(['unregister', 1]), {
  exported: true,
  run: (rt, [name]) => ({type: 'return', value: rt.unregisterProcess(name)}),
});
callableBifs.set(JSON.stringify(['whereis', 1]), {
  exported: true,
  run: (rt, [name]) => ({type: 'return', value: rt.whereisProcess(name)}),
});
callableBifs.set(JSON.stringify(['registered', 0]), {
  exported: true,
  run: rt => ({type: 'return', value: rt.registeredProcesses()}),
});
for (const [name, arity] of [
  ['get', 0], ['get', 1], ['get_keys', 0], ['get_keys', 1],
  ['put', 2], ['erase', 0], ['erase', 1],
]) {
  callableBifs.set(JSON.stringify([name, arity]), {
    exported: true,
    run: (rt, args) => ({type: 'dictionary', name, args}),
  });
}
for (const name of ['send', '!']) {
  callableBifs.set(JSON.stringify([name, 2]), {
    exported: true,
    run: (rt, args, state, budget, pid) => ({
      type: 'return', value: rt.sendPidMessage(args[0], args[1], false, pid),
    }),
  });
}
for (const name of ['send_after', 'start_timer']) {
  callableBifs.set(JSON.stringify([name, 3]), {
    exported: true,
    run: (rt, args) => ({type: 'return', value: rt.startTimer(name, ...args)}),
  });
  callableBifs.set(JSON.stringify([name, 4]), {
    exported: true,
    run: (rt, [delay, destination, message, options]) => ({
      type: 'return', value: rt.startTimerWithOptions(name, delay, destination, message, options),
    }),
  });
}
for (const name of ['read_timer', 'cancel_timer']) {
  callableBifs.set(JSON.stringify([name, 1]), {
    exported: true,
    run: (rt, [ref]) => ({type: 'return', value: rt.accessTimer(ref, name === 'cancel_timer')}),
  });
  callableBifs.set(JSON.stringify([name, 2]), {
    exported: true,
    run: (rt, [ref, options], state, budget, pid) => ({
      type: 'return', value: rt.accessTimerWithOptions(ref, options, name === 'cancel_timer', pid),
    }),
  });
}
let integerOverflow = false;
const SMALL_LIMIT = 1n << 1024n;
// The process slice being run, for reduction accounting.
let activeSlice = null;

function chargeProcessReductions(count) {
  const process = activeSlice?.process;
  if (process && count > 0) process.reductions = (process.reductions ?? 0) + Math.min(count, 4000);
}

function bigintWords(value) {
  return Math.ceil((value < 0n ? -value : value).toString(16).length / 16);
}

// Charges bignum arithmetic like BEAM: one reduction per 16 words, with
// multiplication and division assumed quadratic.
function chargeBigArithmetic(op, left, right) {
  if (activeSlice === null) return;
  const a = bigintWords(left);
  const b = typeof right === 'bigint' ? bigintWords(right) : 0;
  let words;
  if (op === '*') words = a * b;
  else if (op === 'div' || op === 'rem') words = Math.max(a - b + 1, 1) * b;
  else words = Math.max(a, b);
  chargeProcessReductions(Math.floor(words / 16) + 1);
}

function isSmallInteger(value) {
  return value < SMALL_LIMIT && value > -SMALL_LIMIT;
}

// A message queue as a ring buffer. Inserting or removing at position i moves
// min(i, length - i) entries, so both the priority area at the front and the
// newest messages at the back stay cheap even with huge queues.
// Host handles take the place of ports in the term order.
const COMPARE_RANK = {integer: 0, float: 0, atom: 1, reference: 2, fun: 3, host_handle: 4, pid: 5,
  tuple: 6, map: 7, nil: 8, cons: 9, bitstring: 10};

// Orders two different strings by code point (JavaScript's < uses UTF-16 units).
function compareCodePoints(x, y) {
  const length = Math.min(x.length, y.length);
  for (let i = 0; i < length; i++) {
    const a = x.charCodeAt(i);
    const b = y.charCodeAt(i);
    if (a === b) continue;
    if ((a >= 0xd800 && a <= 0xdfff) || (b >= 0xd800 && b <= 0xdfff)) {
      return x.codePointAt(i) < y.codePointAt(i) ? -1 : 1;
    }
    return a < b ? -1 : 1;
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1;
}

const callableBifCache = new Map();
function callableBif(name, arity) {
  let byArity = callableBifCache.get(name);
  if (byArity === undefined) callableBifCache.set(name, byArity = []);
  let fn = byArity[arity];
  if (fn === undefined) fn = byArity[arity] = callableBifs.get(JSON.stringify([name, arity])) ?? null;
  return fn ?? undefined;
}

class Mailbox {
  #buffer = new Array(16);
  #head = 0;
  length = 0;

  get(index) {
    return index < this.length ? this.#buffer[(this.#head + index) & (this.#buffer.length - 1)] : undefined;
  }

  #set(index, value) {
    this.#buffer[(this.#head + index) & (this.#buffer.length - 1)] = value;
  }

  #grow() {
    const buffer = new Array(this.#buffer.length * 2);
    for (let i = 0; i < this.length; i++) buffer[i] = this.get(i);
    this.#buffer = buffer;
    this.#head = 0;
  }

  push(value) {
    if (this.length === this.#buffer.length) this.#grow();
    this.length++;
    this.#set(this.length - 1, value);
  }

  insertAt(index, value) {
    if (this.length === this.#buffer.length) this.#grow();
    this.length++;
    if (index < (this.length >> 1)) {
      this.#head = (this.#head - 1) & (this.#buffer.length - 1);
      for (let i = 0; i < index; i++) this.#set(i, this.get(i + 1));
    } else {
      for (let i = this.length - 1; i > index; i--) this.#set(i, this.get(i - 1));
    }
    this.#set(index, value);
  }

  removeAt(index) {
    if (index < (this.length >> 1)) {
      for (let i = index; i > 0; i--) this.#set(i, this.get(i - 1));
      this.#set(0, undefined);
      this.#head = (this.#head + 1) & (this.#buffer.length - 1);
    } else {
      for (let i = index; i < this.length - 1; i++) this.#set(i, this.get(i + 1));
      this.#set(this.length - 1, undefined);
    }
    this.length--;
  }

  toArray() {
    const values = new Array(this.length);
    for (let i = 0; i < this.length; i++) values[i] = this.get(i);
    return values;
  }
}

const SCHEDULER_SLICE_MS = 10;
const scheduleMacrotask = (() => {
  if (typeof globalThis.setImmediate === 'function') return callback => globalThis.setImmediate(callback);
  if (typeof globalThis.MessageChannel === 'function') {
    const channel = new MessageChannel();
    const callbacks = [];
    channel.port1.onmessage = () => callbacks.shift()();
    return callback => { callbacks.push(callback); channel.port2.postMessage(null); };
  }
  return callback => setTimeout(callback, 0);
})();

function checkInteger(value) {
  if (value < SMALL_LIMIT && value > -SMALL_LIMIT) return value;
  if ((value < 0n ? -value : value) >> MAX_INTEGER_BITS !== 0n) {
    integerOverflow = true;
    return null;
  }
  return value;
}

function addGuardedBifs(entries, guard, errorReason = 'badarg') {
  for (const [name, arity] of entries) {
    callableBifs.set(JSON.stringify([name, arity]), {
      exported: true,
      run: (rt, args) => {
        integerOverflow = false;
        const value = guard(rt, name, args);
        if (value === null) rt.raiseError(rt.atom(integerOverflow ? 'system_limit' : errorReason));
        return {type: 'return', value};
      },
    });
  }
}
addGuardedBifs([['hd', 1], ['tl', 1], ['length', 1], ['tuple_size', 1], ['element', 2],
  ['list_to_tuple', 1], ['tuple_to_list', 1]],
  (rt, name, args) => rt.guardListTuple(name, ...args));
addGuardedBifs([['bit_size', 1], ['byte_size', 1], ['binary_part', 2], ['binary_part', 3]],
  (rt, name, args) => rt.guardBitstringBif(name, ...args));
addGuardedBifs([['binary_to_list', 1], ['binary_to_list', 3]], (rt, name, args) => {
  const bits = bitstrings.get(args[0]);
  if (!bits || bits[1] % 8 !== 0) return null;
  const bytes = bits[0];
  let start = 0;
  let end = bytes.length;
  if (args.length === 3) {
    const [first, last] = args.slice(1);
    if (typeof first !== 'bigint' || typeof last !== 'bigint' ||
        first < 1n || last < first || last > BigInt(bytes.length)) return null;
    start = Number(first - 1n);
    end = Number(last);
  }
  let result = nil;
  for (let i = end - 1; i >= start; i--) result = rt.cons(BigInt(bytes[i]), result);
  return result;
});
addGuardedBifs([['abs', 1], ['trunc', 1], ['round', 1], ['floor', 1], ['ceil', 1], ['float', 1]],
  (rt, name, args) => rt.guardArithmetic(name, ...args));
addGuardedBifs([['+', 1], ['+', 2], ['-', 1], ['-', 2], ['*', 2], ['/', 2]],
  (rt, name, args) => rt.guardArithmetic(args.length === 1 ? name === '-' ? 'neg' : 'pos' : name, ...args),
  'badarith');
addGuardedBifs([['band', 2], ['bor', 2], ['bxor', 2], ['bnot', 1], ['div', 2], ['rem', 2]],
  (rt, name, args) => rt.guardArithmetic(name, ...args), 'badarith');
addGuardedBifs([
  ['integer_to_list', 1], ['integer_to_list', 2],
  ['integer_to_binary', 1], ['integer_to_binary', 2],
], (rt, name, [value, base = 10n]) => {
  if (typeof value !== 'bigint' || typeof base !== 'bigint' || base < 2n || base > 36n) return null;
  const text = value.toString(Number(base)).toUpperCase();
  if (name === 'integer_to_binary') {
    return rt.bitstring(Array.from(text, char => char.charCodeAt(0)), text.length * 8);
  }
  let list = nil;
  for (let i = text.length - 1; i >= 0; i--) list = rt.cons(BigInt(text.charCodeAt(i)), list);
  return list;
});
addGuardedBifs([['is_function', 2]], (rt, name, [fun, arity]) => {
  const result = rt.isFunctionArity(fun, arity);
  return result === null ? null : rt.atom(result ? 'true' : 'false');
});
addGuardedBifs([['setelement', 3]], (rt, name, [index, tuple, value]) => {
  const elements = tuples.get(tuple);
  if (!elements || typeof index !== 'bigint' || index < 1n || index > BigInt(elements.length)) return null;
  const copy = elements.slice();
  copy[Number(index) - 1] = value;
  return rt.tuple(copy);
});
addGuardedBifs([['float_to_list', 1]], (rt, name, [value]) => {
  if (!floats.has(value)) return null;
  // Matches the C library's "%.20e", which OTP uses for float_to_list/1.
  const [mantissa, exponent] = floats.get(value).toExponential(20).split('e');
  const sign = exponent[0] === '-' ? '-' : '+';
  const text = `${mantissa}e${sign}${exponent.replace(/^[+-]/, '').padStart(2, '0')}`;
  return listFromArray(Array.from(text, char => BigInt(char.charCodeAt(0))));
});
addGuardedBifs([['++', 2]], (rt, name, [left, right]) => {
  const elements = properList(left);
  return elements === null ? null : listFromArray(elements, right);
});
addGuardedBifs([['--', 2]], (rt, name, [left, right]) => {
  const kept = properList(left);
  const removed = properList(right);
  if (kept === null || removed === null) return null;
  for (const value of removed) {
    const index = kept.findIndex(candidate => rt.equalExact(candidate, value));
    if (index >= 0) kept.splice(index, 1);
  }
  return listFromArray(kept);
});

// Functions that OTP implements as BIFs in modules other than erlang. Their
// BEAM bodies only call erlang:nif_error/1, so registering such a module
// replaces them with these implementations, as the BEAM loader does.
function keyFind(rt, key, position, list) {
  if (typeof position !== 'bigint' || position < 1n) rt.raiseError(rt.atom('badarg'));
  const index = Number(position);
  let cursor = list;
  while (isCons(cursor)) {
    const [head, tail] = consValue(cursor);
    const elements = tuples.get(head);
    if (elements && elements.length >= index && rt.equalNumeric(elements[index - 1], key)) return head;
    cursor = tail;
  }
  if (cursor !== nil) rt.raiseError(rt.atom('badarg'));
  return null;
}
const bundledModules = new Set(['erts_internal', 'persistent_term', 'atomics', 'counters', 'prim_eval', 'maps', 'lists',
  'beam2js_user', 'beam2js_shell', 'prim_file', 'prim_buffer', 'prim_tty', 'dom', 'http', 'crypto']);

const moduleBifs = new Map([['lists', [
  ['reverse', 2, (rt, [list, tail]) => {
    const elements = properList(list);
    if (elements === null) rt.raiseError(rt.atom('badarg'));
    let result = tail;
    for (const value of elements) result = rt.cons(value, result);
    return result;
  }],
  ['member', 2, (rt, [value, list]) => {
    let cursor = list;
    while (isCons(cursor)) {
      const [head, tail] = consValue(cursor);
      if (rt.equalExact(head, value)) return rt.atom('true');
      cursor = tail;
    }
    if (cursor !== nil) rt.raiseError(rt.atom('badarg'));
    return rt.atom('false');
  }],
  ['keyfind', 3, (rt, args) => keyFind(rt, ...args) ?? rt.atom('false')],
  ['keymember', 3, (rt, args) => rt.atom(keyFind(rt, ...args) === null ? 'false' : 'true')],
  ['keysearch', 3, (rt, args) => {
    const found = keyFind(rt, ...args);
    return found === null ? rt.atom('false') : rt.tuple([rt.atom('value'), found]);
  }],
]]]);

function properList(value) {
  const elements = [];
  while (isCons(value)) {
    const [head, tail] = consValue(value);
    elements.push(head);
    value = tail;
  }
  return value === nil ? elements : null;
}

function listFromArray(elements, tail = nil) {
  let result = tail;
  for (let i = elements.length - 1; i >= 0; i--) result = Object.freeze([CONS, [elements[i], result]]);
  return result;
}

// Binary syntax support. Field flag bits: 1 = signed, 2 = little-endian
// (native is treated as little-endian, as on every common JavaScript host).
const BS_SIGNED = 1;
const BS_LITTLE = 2;
// A match context is internal to compiled code: it lives in registers but is
// never stored inside a term. Its state is mutable, like BEAM's.
const MATCH_CONTEXT = 11;
// ArrayBuffer -> number of bytes in use. A binary whose bytes end at the used
// mark can be extended in place, as BEAM does for writable binaries.
const writableBuffers = new WeakMap();
// Buffers reserved by bs_init_writable keep their capacity; grown ones are exact.
const reservedBuffers = new WeakSet();

function makeBitstring(bytes, bitLength) {
  return Object.freeze([BITSTRING, [bytes, bitLength]]);
}

function readBitsNumber(bytes, position, count) {
  let value = 0;
  while (count > 0) {
    const offset = position & 7;
    const available = 8 - offset;
    const take = available < count ? available : count;
    const chunk = (bytes[position >> 3] >> (available - take)) & ((1 << take) - 1);
    value = value * (1 << take) + chunk;
    position += take;
    count -= take;
  }
  return value;
}

function readBits(bytes, position, count) {
  if (count <= 48) return BigInt(readBitsNumber(bytes, position, count));
  let value = 0n;
  while (count > 0) {
    const take = count > 48 ? 48 : count;
    value = (value << BigInt(take)) | BigInt(readBitsNumber(bytes, position, take));
    position += take;
    count -= take;
  }
  return value;
}

function decodeInteger(bytes, position, size, flags) {
  let value;
  if (flags & BS_LITTLE && size > 8) {
    const whole = size >> 3;
    value = 0n;
    for (let i = 0; i < whole; i++) {
      value |= BigInt(readBitsNumber(bytes, position + i * 8, 8)) << BigInt(i * 8);
    }
    const rest = size & 7;
    if (rest) value |= BigInt(readBitsNumber(bytes, position + whole * 8, rest)) << BigInt(whole * 8);
  } else {
    value = readBits(bytes, position, size);
  }
  if (flags & BS_SIGNED && size > 0 && value >= 1n << BigInt(size - 1)) value -= 1n << BigInt(size);
  return value;
}

function copyBits(bytes, position, count) {
  if ((position & 7) === 0) {
    const start = position >> 3;
    const view = bytes.subarray(start, start + Math.ceil(count / 8));
    if ((count & 7) === 0 || (view[view.length - 1] & (0xff >> (count & 7))) === 0) return view;
    const copy = view.slice();
    copy[copy.length - 1] &= (0xff << (8 - (count & 7))) & 0xff;
    return copy;
  }
  const writer = new BitWriter(Math.ceil(count / 8));
  writer.copyBits(bytes, position, count);
  return writer.bytes.subarray(0, Math.ceil(count / 8));
}

class BitWriter {
  constructor(capacity, buffer = null, start = 0, bits = 0) {
    this.buffer = buffer ?? new ArrayBuffer(Math.max(capacity, 1));
    this.start = start;
    this.bits = bits;
    this.bytes = new Uint8Array(this.buffer, start);
  }

  ensure(extra) {
    const needed = Math.ceil((this.bits + extra) / 8);
    if (needed <= this.bytes.length) return;
    const buffer = new ArrayBuffer(Math.max(needed * 2, 64));
    const bytes = new Uint8Array(buffer);
    bytes.set(this.bytes.subarray(0, Math.ceil(this.bits / 8)));
    this.buffer = buffer;
    this.start = 0;
    this.bytes = bytes;
  }

  writeNumber(value, count) {
    // value is a non-negative integer below 2 ** count, with count <= 48.
    while (count > 0) {
      const offset = this.bits & 7;
      const room = 8 - offset;
      const take = room < count ? room : count;
      const chunk = Math.floor(value / 2 ** (count - take)) & ((1 << take) - 1);
      this.bytes[this.bits >> 3] |= chunk << (room - take);
      this.bits += take;
      count -= take;
    }
  }

  writeInteger(value, size, flags) {
    this.ensure(size);
    const modulus = 1n << BigInt(size);
    let unsigned = value % modulus;
    if (unsigned < 0n) unsigned += modulus;
    if (flags & BS_LITTLE && size > 8) {
      const whole = size >> 3;
      for (let i = 0; i < whole; i++) {
        this.writeNumber(Number((unsigned >> BigInt(i * 8)) & 0xffn), 8);
      }
      const rest = size & 7;
      if (rest) this.writeNumber(Number(unsigned >> BigInt(whole * 8)), rest);
      return;
    }
    if (size <= 48) {
      this.writeNumber(Number(unsigned), size);
      return;
    }
    let remaining = size;
    while (remaining > 0) {
      const take = remaining % 48 || 48;
      remaining -= take;
      this.writeNumber(Number((unsigned >> BigInt(remaining)) & ((1n << BigInt(take)) - 1n)), take);
    }
  }

  copyBits(bytes, position, count) {
    this.ensure(count);
    if ((this.bits & 7) === 0 && (position & 7) === 0) {
      const whole = count >> 3;
      this.bytes.set(bytes.subarray(position >> 3, (position >> 3) + whole), this.bits >> 3);
      this.bits += whole * 8;
      position += whole * 8;
      count -= whole * 8;
    }
    while (count > 0) {
      const take = count > 24 ? 24 : count;
      this.writeNumber(readBitsNumber(bytes, position, take), take);
      position += take;
      count -= take;
    }
  }

  writeBytes(values) {
    this.ensure(values.length * 8);
    for (const value of values) this.writeNumber(value, 8);
  }

  finish(writable) {
    const length = Math.ceil(this.bits / 8);
    const bytes = new Uint8Array(this.buffer, this.start, length);
    if (writable) writableBuffers.set(this.buffer, this.start + length);
    return makeBitstring(bytes, this.bits);
  }
}

function encodeUtf(codepoint, type, flags) {
  if (typeof codepoint !== 'bigint' || codepoint < 0n || codepoint > 0x10ffffn ||
      (codepoint >= 0xd800n && codepoint <= 0xdfffn)) return null;
  const value = Number(codepoint);
  if (type === 'utf8') {
    if (value < 0x80) return [value];
    if (value < 0x800) return [0xc0 | (value >> 6), 0x80 | (value & 0x3f)];
    if (value < 0x10000) return [0xe0 | (value >> 12), 0x80 | ((value >> 6) & 0x3f), 0x80 | (value & 0x3f)];
    return [0xf0 | (value >> 18), 0x80 | ((value >> 12) & 0x3f), 0x80 | ((value >> 6) & 0x3f), 0x80 | (value & 0x3f)];
  }
  const little = flags & BS_LITTLE;
  const unit = (word, size) => {
    const out = [];
    for (let i = size - 1; i >= 0; i--) out.push((word >> (i * 8)) & 0xff);
    return little ? out.reverse() : out;
  };
  if (type === 'utf32') return unit(value, 4);
  if (value < 0x10000) return unit(value, 2);
  const rest = value - 0x10000;
  return [...unit(0xd800 | (rest >> 10), 2), ...unit(0xdc00 | (rest & 0x3ff), 2)];
}

function decodeUtf(context, type, flags) {
  const {bytes, size} = context;
  let position = context.position;
  const available = size - position;
  const byteAt = offset => readBitsNumber(bytes, position + offset * 8, 8);
  if (type === 'utf8') {
    if (available < 8) return null;
    const first = byteAt(0);
    let length;
    let value;
    if (first < 0x80) return [first, 8];
    if (first >= 0xc2 && first < 0xe0) { length = 2; value = first & 0x1f; }
    else if (first >= 0xe0 && first < 0xf0) { length = 3; value = first & 0x0f; }
    else if (first >= 0xf0 && first < 0xf5) { length = 4; value = first & 0x07; }
    else return null;
    if (available < length * 8) return null;
    for (let i = 1; i < length; i++) {
      const next = byteAt(i);
      if ((next & 0xc0) !== 0x80) return null;
      value = (value << 6) | (next & 0x3f);
    }
    if ((length === 3 && value < 0x800) || (length === 4 && (value < 0x10000 || value > 0x10ffff)) ||
        (value >= 0xd800 && value <= 0xdfff)) return null;
    return [value, length * 8];
  }
  const word = (offset, count) => {
    let value = 0;
    for (let i = 0; i < count; i++) {
      const byte = byteAt(offset + i);
      value += flags & BS_LITTLE ? byte * 2 ** (8 * i) : byte * 2 ** (8 * (count - 1 - i));
    }
    return value;
  };
  if (type === 'utf32') {
    if (available < 32) return null;
    const value = word(0, 4);
    if (value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return null;
    return [value, 32];
  }
  if (available < 16) return null;
  const high = word(0, 2);
  if (high < 0xd800 || high > 0xdfff) return [high, 16];
  if (high > 0xdbff || available < 32) return null;
  const low = word(2, 2);
  if (low < 0xdc00 || low > 0xdfff) return null;
  return [0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00), 32];
}

// IEEE 754 binary16 encoding with round-to-nearest-even; overflow gives infinity, as in OTP.
function halfFloatBits(number) {
  const sign = number < 0 || Object.is(number, -0) ? 0x8000 : 0;
  let magnitude = Math.abs(number);
  if (magnitude === 0) return sign;
  if (magnitude < 2 ** -14) {
    const fraction = roundEven(magnitude / 2 ** -24);
    return sign | fraction;
  }
  let exponent = Math.floor(Math.log2(magnitude));
  if (2 ** exponent > magnitude) exponent--;
  if (2 ** (exponent + 1) <= magnitude) exponent++;
  let fraction = roundEven((magnitude / 2 ** exponent - 1) * 1024);
  if (fraction === 1024) {
    fraction = 0;
    exponent++;
  }
  if (exponent > 15) return sign | 0x7c00;
  return sign | ((exponent + 15) << 10) | fraction;
}

function roundEven(value) {
  const floor = Math.floor(value);
  const difference = value - floor;
  if (difference > 0.5 || (difference === 0.5 && floor % 2 === 1)) return floor + 1;
  return floor;
}

// Set when a segment size is valid but too large, which BEAM reports as
// system_limit rather than badarg.
let segmentSystemLimit = false;
// [segment, type, error, value] describing the last bs_create_bin failure.
let segmentFailure = null;

function segmentBits(size, unit) {
  if (typeof size !== 'bigint' || size < 0n) return null;
  const bits = size * BigInt(unit);
  if (bits > BigInt(Number.MAX_SAFE_INTEGER)) {
    segmentSystemLimit = true;
    return null;
  }
  return Number(bits);
}

function isAtom(value) {
  return typeof value === 'symbol' && Symbol.keyFor(value) !== undefined;
}

function isCons(value) {
  return Array.isArray(value) && value[0] === CONS;
}

function consValue(value) {
  return isCons(value) ? value[1] : undefined;
}

function isTerm(value) {
  return typeof value === 'bigint' || isAtom(value) || value === nil ||
    (Array.isArray(value) && Number.isInteger(value[0]) &&
      value[0] >= CONS && value[0] <= NIL);
}

function termType(value) {
  if (typeof value === 'bigint') return 'integer';
  if (isAtom(value)) return 'atom';
  if (value === nil) return 'nil';
  if (Array.isArray(value)) {
    switch (value[0]) {
      case CONS: return 'cons';
      case FLOAT: return 'float';
      case TUPLE: return 'tuple';
      case BITSTRING: return 'bitstring';
      case HOST_HANDLE: return 'host_handle';
      case PID: return 'pid';
      case REFERENCE: return 'reference';
      case FUN: return 'fun';
      case MAP: return 'map';
    }
  }
  throw new TypeError('unsupported Erlang term');
}

function compareBitstrings(left, right) {
  const [a, aLength] = bitstrings.get(left);
  const [b, bLength] = bitstrings.get(right);
  const common = Math.min(aLength, bLength);
  const fullBytes = Math.floor(common / 8);
  for (let i = 0; i < fullBytes; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  const remaining = common % 8;
  if (remaining) {
    const mask = (0xff << (8 - remaining)) & 0xff;
    const x = a[fullBytes] & mask;
    const y = b[fullBytes] & mask;
    if (x !== y) return x < y ? -1 : 1;
  }
  return aLength === bLength ? 0 : aLength < bLength ? -1 : 1;
}

export class ErlangError extends Error {
  constructor(reason, erlangClass = 'error', stack = nil) {
    if (!isTerm(reason)) throw new TypeError('error reason must be a supported Erlang term');
    const tag = tuples.get(reason)?.[0] ?? reason;
    super(`Erlang ${isAtom(tag) ? Symbol.keyFor(tag) : 'error'}`);
    this.name = 'ErlangError';
    this.erlangClass = erlangClass;
    this.reason = reason;
    this.stack = stack;
  }
}

// Termination by an exit signal; unlike an exception it cannot be caught by try/catch.
class ProcessExit extends ErlangError {
  constructor(reason) {
    super(reason, 'exit');
  }
}

export class Runtime {
  smallLimit = SMALL_LIMIT;
  #hostObjects = new WeakMap();
  #processes = new WeakMap();
  #pidHandles = new WeakMap();
  #pidProcesses = new WeakMap();
  #localPids = new WeakSet();
  #livePids = new WeakSet();
  #pidsById = new Map();
  #refsById = new Map();
  #aliases = new Map();
  #halted = false;
  #onHalt;
  #registered = new Map();
  #knownAtoms = new Set();
  #nodeId;
  // The broker may replace the local placeholder only before terms use it.
  #identityAllocated = false;
  #distribution;
  #distributionUsed = false;
  #onDistributionError;
  #stdout;
  #ready = [];
  #waiting = new Set(); // Keep blocked processes alive even without an external PID reference.
  #readyHead = 0;
  #tickPending = false;
  #functionCache = new Map();
  backtraceDepth = 8;
  #inTick = false;
  #reductionLimit;
  #onProcessError;
  #clock;
  #timers = new Map();
  #processLinks = new WeakMap();
  #processMonitors = new WeakMap();
  #processMonitoredBy = new WeakMap();
  #moduleBaseURL;
  #moduleLoads = new Map();
  #moduleWaits = new Map();
  #onLoads = new Map();
  #locations = new Map();
  #moduleInfoData = new Map();
  #nifLoads = new Map();

  constructor({schedulers = 1, reductionLimit = 1000,
    moduleBaseURL = globalThis.document?.baseURI ?? new URL('../', import.meta.url),
    onProcessError = (pid, error) => console.error('Erlang-spawned process failed:', error),
    onDistributionError = error => console.error('Beam2JS distribution failed:', error),
    onHalt = status => {
      if (globalThis.process?.exit) globalThis.process.exit(typeof status === 'number' ? status : 1);
    },
    clock = {now: () => performance.now(), setTimeout: (callback, delay) => setTimeout(callback, delay),
      clearTimeout: handle => clearTimeout(handle)},
    arguments: initArguments = {root: ['/'], progname: ['erl'], home: ['/']},
    plainArguments = [],
    stdout = defaultStdout(), terminal, fileBaseURL = moduleBaseURL,
    fetch: fetchFile = globalThis.fetch?.bind(globalThis)} = {}) {
    if (!Number.isSafeInteger(schedulers) || schedulers < 1 ||
        !Number.isSafeInteger(reductionLimit) || reductionLimit < 1) {
      throw new RangeError('schedulers and reductionLimit must be positive safe integers');
    }
    if (typeof onProcessError !== 'function') throw new TypeError('onProcessError must be a function');
    if (!clock || typeof clock.now !== 'function' || typeof clock.setTimeout !== 'function' ||
        typeof clock.clearTimeout !== 'function') throw new TypeError('clock requires now, setTimeout and clearTimeout');
    this.#reductionLimit = reductionLimit;
    this.#nodeId = createRuntimeId();
    if (typeof onDistributionError !== 'function') throw new TypeError('onDistributionError must be a function');
    this.#onDistributionError = onDistributionError;
    this.#onProcessError = onProcessError;
    if (typeof onHalt !== 'function') throw new TypeError('onHalt must be a function');
    this.#onHalt = onHalt;
    this.#clock = clock;
    this.#moduleBaseURL = new URL(moduleBaseURL);
    if (typeof initArguments !== 'object' || initArguments === null ||
        Object.values(initArguments).some(values => !Array.isArray(values)) || !Array.isArray(plainArguments)) {
      throw new TypeError('arguments must map flags to arrays, and plainArguments must be an array');
    }
    // init:get_arguments/0 flags and init:get_plain_arguments/0.
    this.initArguments = initArguments;
    this.plainArguments = plainArguments;
    if (typeof stdout !== 'function') throw new TypeError('stdout must be a function');
    if (terminal !== undefined && (!terminal || typeof terminal.write !== 'function' ||
        typeof terminal.onData !== 'function' || typeof terminal.size !== 'function')) {
      throw new TypeError('terminal requires write, onData and size methods');
    }
    this.#stdout = stdout;
    this.terminal = terminal;
    this.fileBaseURL = new URL(fileBaseURL).href;
    if (typeof fetchFile !== 'function') throw new TypeError('fetch must be a function');
    this.fetchFile = fetchFile;
    this.modules = new Map();
  }

  // Output of the default user IO server.
  writeStdout(text) {
    this.#stdout(text);
  }

  // The group leader of processes that have none: the registered user
  // process, started on first use.
  #defaultGroupLeader() {
    const user = this.#registered.get(this.atom('user'));
    if (user) return user.pid;
    const {pid, result} = this.spawnProcess('beam2js_user', 'server', []);
    result.catch(() => {});
    this.registerProcess(this.atom('user'), pid);
    this.#pidProcesses.get(pid).groupLeader = pid;
    return pid;
  }

  get moduleBaseURL() {
    return this.#moduleBaseURL.href;
  }

  get nodeId() {
    return this.#nodeId;
  }

  assignDistributionNodeId(node) {
    if (this.#identityAllocated || typeof node !== 'string' || !/^[0-9a-f]{32}$/.test(node)) {
      throw new Error('invalid or late distribution node assignment');
    }
    this.#nodeId = BigInt(`0x${node}`);
  }

  get distributionConnected() {
    return this.#distribution?.ready ?? false;
  }

  async connectDistribution(url) {
    if (this.#distributionUsed) throw new Error('a runtime can connect to distribution only once');
    if (this.#identityAllocated) {
      throw new Error('connect distribution before creating processes or references');
    }
    const connection = new DistributionConnection(this, url, this.#onDistributionError);
    this.#distribution = connection;
    this.#distributionUsed = true;
    try {
      await connection.connect();
    } catch (error) {
      if (this.#distribution === connection) {
        this.#distribution = undefined;
        this.#distributionUsed = false;
      }
      throw error;
    }
  }

  async authenticateDistribution(username, password) {
    const connection = this.#distribution;
    if (!connection) throw new Error('distribution transport is not connected');
    try {
      await connection.authenticate(username, password);
    } catch (error) {
      if (error?.code === 1008) {
        return this.tuple([this.atom('error'), this.atom('authentication_failed')]);
      }
      throw error;
    }
    if (this.#distribution !== connection || !connection.ready) {
      throw new Error('distribution authentication did not establish a session');
    }
    this.#registerDistributedProcesses();
    return this.atom('ok');
  }

  disconnectDistribution() {
    this.#distribution?.close();
  }

  waitForDistributionRegistration(pid) {
    if (!isTerm(pid) || !this.#localPids.has(pid)) this.raiseError(this.atom('badarg'));
    if (!this.#distribution) return Promise.reject(new Error('distribution is not connected'));
    return this.#distribution.waitForRegistration(pid);
  }

  hostHandle(value) {
    if ((typeof value !== 'object' || value === null) && typeof value !== 'function') {
      throw new TypeError('host handle requires a JavaScript object or function');
    }
    let handle = this.#hostObjects.get(value);
    if (!handle) {
      handle = Object.freeze([HOST_HANDLE, {owner: this, value, id: nextHostHandleId++}]);
      this.#hostObjects.set(value, handle);
    }
    return handle;
  }

  hostValue(handle) {
    const data = hostHandles.get(handle);
    if (!data || data.owner !== this) throw new TypeError('expected a host handle from this runtime');
    return data.value;
  }

  atom(name) {
    if (typeof name !== 'string') throw new TypeError('atom name must be a string');
    this.#knownAtoms.add(name);
    return Symbol.for(name);
  }

  internDistributedAtom(name) {
    if ((!this.#knownAtoms.has(name) && this.#knownAtoms.size >= MAX_DISTRIBUTED_ATOMS) ||
        (!existingAtoms.has(name) && existingAtoms.size >= MAX_DISTRIBUTED_ATOMS)) {
      throw new RangeError('distributed atom table limit exceeded');
    }
    existingAtoms.add(name);
    return this.atom(name);
  }

  makeFun(module, name, arity, environment = []) {
    if (typeof module !== 'string' || typeof name !== 'string' ||
        !Number.isInteger(arity) || arity < 0 || arity > 255 ||
        !Array.isArray(environment) || environment.some(value => !isTerm(value))) {
      throw new TypeError('invalid Erlang fun definition');
    }
    return Object.freeze([FUN, Object.freeze({id: nextFunId++, module, name, arity,
      environment: Object.freeze(environment.slice())})]);
  }

  funValue(value) {
    if (!funs.has(value)) throw new TypeError('expected Erlang fun');
    return funs.get(value);
  }

  funArity(value) {
    const data = this.funValue(value);
    return data.arity - data.environment.length;
  }

  invokeFun(value, args) {
    if (!funs.has(value)) this.raiseError(this.atom('badfun'));
    const data = this.funValue(value);
    const callArgs = this.funCallArgs(value, args);
    const process = this.#newProcess(data.module, data.name, callArgs);
    process.external = false;
    process.status = 'running';
    let failed = false;
    let failure;
    try {
      const result = this.#runProcess(process, Infinity);
      if (result.waiting) throw new Error('synchronous fun invocation cannot wait for a message');
      if (!result.done) throw new Error('unexpected yield in synchronous fun invocation');
      return result.value;
    } catch (error) {
      failed = true;
      failure = error;
      throw error;
    } finally {
      try {
        this.#finishProcess(process, 'completed');
      } catch (error) {
        if (failed) throw new AggregateError([failure, error], 'fun process and timer cleanup failed');
        throw error;
      }
    }
  }

  funCallArgs(value, args) {
    const data = this.funValue(value);
    if (args.length !== this.funArity(value)) {
      this.raiseError(this.tuple([this.atom('badarity'), this.tuple([value, listFromArray(args)])]));
    }
    return [...args, ...data.environment];
  }

  // is_function/2: null when the arity is not a non-negative integer (badarg).
  isFunctionArity(value, arity) {
    if (typeof arity !== 'bigint' || arity < 0n) return null;
    return funs.has(value) && BigInt(this.funArity(value)) === arity;
  }

  externalFun(module, name, arity) {
    const key = `${module}:${name}/${arity}`;
    let fun = externalFuns.get(key);
    if (!fun) {
      fun = Object.freeze([FUN, Object.freeze({id: nextFunId++, module, name, arity,
        environment: Object.freeze([]), external: true})]);
      externalFuns.set(key, fun);
    }
    return fun;
  }

  // The pid term with the given serial number (as decoded from text or the
  // external term format). Unknown serials yield pids of no process.
  lookupPid(id) {
    return this.lookupPidNode(this.#nodeId, id);
  }

  lookupPidNode(nodeId, id) {
    if (BigInt(nodeId) === this.#nodeId) this.#identityAllocated = true;
    const identity = makePidId(nodeId, id);
    const pid = this.#pidsById.get(identity)?.deref();
    if (pid) return pid;
    const fresh = Object.freeze([PID, identity]);
    this.#pidsById.set(identity, new WeakRef(fresh));
    return fresh;
  }

  isErlangBif(name, arity) {
    return isErlangBif(name, arity);
  }

  lookupRef(id) {
    return this.lookupRefNode(this.#nodeId, id);
  }

  lookupRefNode(nodeId, id) {
    if (BigInt(nodeId) === this.#nodeId) this.#identityAllocated = true;
    const identity = makePidId(nodeId, id);
    const reference = this.#refsById.get(identity)?.deref();
    if (reference) return reference;
    const fresh = Object.freeze([REFERENCE, identity]);
    this.#refsById.set(identity, new WeakRef(fresh));
    return fresh;
  }

  makeRef() {
    this.#identityAllocated = true;
    return this.lookupRefNode(this.#nodeId, nextReferenceId++);
  }

  // Map entries are kept sorted by key in exact term order, like BEAM's flatmaps:
  // lookups are binary searches and equality and ordering are linear.
  map(entries = []) {
    if (!Array.isArray(entries)) throw new TypeError('map entries must be an array');
    let sorted = true;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!Array.isArray(entry) || entry.length !== 2) throw new TypeError('invalid map entry');
      if (!isTerm(entry[0]) || !isTerm(entry[1])) throw new TypeError('map requires Erlang terms');
      if (sorted && i > 0 && compareExact(this, entries[i - 1][0], entry[0]) >= 0) sorted = false;
    }
    let ordered = entries;
    if (!sorted) {
      // A stable sort keeps duplicate keys in input order; the last one wins.
      ordered = entries.slice().sort((a, b) => compareExact(this, a[0], b[0]));
      const unique = [];
      for (const entry of ordered) {
        if (unique.length && compareExact(this, unique[unique.length - 1][0], entry[0]) === 0) {
          unique[unique.length - 1] = entry;
        } else unique.push(entry);
      }
      ordered = unique;
    }
    const result = new Array(ordered.length);
    for (let i = 0; i < ordered.length; i++) {
      const entry = ordered[i];
      result[i] = Object.isFrozen(entry) ? entry : Object.freeze([entry[0], entry[1]]);
    }
    return Object.freeze([MAP, Object.freeze(result)]);
  }

  // Index of key in sorted map entries, or -(insertion point) - 1.
  #mapSearch(entries, key) {
    let low = 0;
    let high = entries.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const order = compareExact(this, entries[mid][0], key);
      if (order < 0) low = mid + 1;
      else if (order > 0) high = mid - 1;
      else return mid;
    }
    return -low - 1;
  }

  // The entry of a map's entry array with the given key, or undefined.
  #mapEntry(entries, key) {
    const position = this.#mapSearch(entries, key);
    return position >= 0 ? entries[position] : undefined;
  }

  mapSize(value) {
    if (!maps.has(value)) throw new TypeError('expected Erlang map');
    return BigInt(maps.get(value).length);
  }

  mapGet(value, key) {
    if (!maps.has(value)) this.raiseError(this.tuple([this.atom('badmap'), value]));
    const entry = this.#mapEntry(maps.get(value), key);
    return entry === undefined ? null : entry[1];
  }

  mapPut(value, entries) {
    if (!maps.has(value)) this.raiseError(this.tuple([this.atom('badmap'), value]));
    const current = maps.get(value);
    if (entries.length === 1) {
      const [key, item] = entries[0];
      if (!isTerm(key) || !isTerm(item)) throw new TypeError('map requires Erlang terms');
      const position = this.#mapSearch(current, key);
      const result = current.slice();
      if (position >= 0) result[position] = Object.freeze([key, item]);
      else result.splice(-position - 1, 0, Object.freeze([key, item]));
      return Object.freeze([MAP, Object.freeze(result)]);
    }
    return this.map([...current, ...entries]);
  }

  mapPutExact(value, entries) {
    if (!maps.has(value)) this.raiseError(this.tuple([this.atom('badmap'), value]));
    let missing;
    for (const [key] of entries) {
      if (this.mapGet(value, key) === null &&
          (missing === undefined || compareExact(this, key, missing) < 0)) missing = key;
    }
    if (missing !== undefined) this.raiseError(this.tuple([this.atom('badkey'), missing]));
    return this.mapPut(value, entries);
  }

  mapRemove(value, keys) {
    if (!maps.has(value)) this.raiseError(this.tuple([this.atom('badmap'), value]));
    const result = maps.get(value)
      .filter(([key]) => !keys.some(candidate => this.equalExact(key, candidate)))
      .map(entry => [entry[0], entry[1]]);
    return this.map(result);
  }

  mapUpdate(value, key, replacement) {
    if (!maps.has(value)) this.raiseError(this.tuple([this.atom('badmap'), value]));
    if (this.mapGet(value, key) === null) this.raiseError(this.tuple([this.atom('badkey'), key]));
    return this.mapPut(value, [[key, replacement]]);
  }

  mapEntries(value) {
    if (!maps.has(value)) this.raiseError(this.tuple([this.atom('badmap'), value]));
    return maps.get(value).map(entry => [entry[0], entry[1]]);
  }

  mapOrderedEntries(value) {
    if (!maps.has(value)) this.raiseError(this.tuple([this.atom('badmap'), value]));
    return maps.get(value).slice().sort((left, right) => this.compare(left[0], right[0]))
      .map(entry => [entry[0], entry[1]]);
  }

  raiseError(reason) {
    throw new ErlangError(reason, 'error');
  }

  // erlang:error/2,3: the arguments (unless `none`) replace the caller frame's
  // arity, and an error_info option is added to that frame's location.
  raiseErrorWithArgs(reason, args, options) {
    const error = new ErlangError(reason, 'error');
    if (args !== undefined && args !== this.atom('none')) {
      if (!this.isType('is_list', args)) this.raiseError(this.atom('badarg'));
      error.callerArgs = args;
    }
    if (options !== undefined) {
      if (!this.isType('is_list', options)) this.raiseError(this.atom('badarg'));
      for (let item = options; isCons(item); item = this.listTail(item)) {
        const option = this.listHead(item);
        if (this.isType('is_tuple', option) && this.tupleSize(option) === 2 &&
            this.tupleElement(option, 1) === this.atom('error_info') &&
            this.isType('is_map', this.tupleElement(option, 2))) {
          error.callerInfo = option;
        }
      }
    }
    throw error;
  }

  raiseFunctionClause(args) {
    const error = new ErlangError(this.atom('function_clause'), 'error');
    error.callArguments = args;
    throw error;
  }

  raiseException(erlangClass, reason, stack = nil) {
    if (typeof erlangClass === 'string') erlangClass = this.atom(erlangClass);
    if (!isAtom(erlangClass)) throw new TypeError('exception class must be an atom');
    throw new ErlangError(reason, Symbol.keyFor(erlangClass), stack);
  }

  // Returns [Class, Reason, RawStack]; the raw stack carries the class for rethrowing.
  takeException(pid) {
    const process = this.#pidProcesses.get(pid);
    const exception = process?.pendingException;
    if (!exception) throw new Error('no exception is being handled');
    process.pendingException = undefined;
    const [erlangClass, reason, stack] = exception;
    return [erlangClass, reason, this.tuple([erlangClass, stack])];
  }

  catchEnd(pid, value) {
    const process = this.#pidProcesses.get(pid);
    if (!process?.pendingException) {
      this.popExceptionHandler(pid);
      return value;
    }
    const [erlangClass, reason, stack] = process.pendingException;
    process.pendingException = undefined;
    switch (Symbol.keyFor(erlangClass)) {
      case 'throw': return reason;
      case 'error': return this.tuple([this.atom('EXIT'), this.tuple([reason, stack])]);
      default: return this.tuple([this.atom('EXIT'), reason]);
    }
  }

  buildStacktrace(raw) {
    if (raw === nil || isCons(raw)) return raw;
    if (this.isType('is_tuple', raw) && this.tupleSize(raw) === 2) return this.buildStacktrace(this.tupleElement(raw, 2));
    return nil;
  }

  raiseRaw(raw, reason) {
    const erlangClass = this.isType('is_tuple', raw) && this.tupleSize(raw) === 2 ? this.tupleElement(raw, 1) : this.atom('error');
    this.raiseException(erlangClass, reason, this.buildStacktrace(raw));
  }

  // raw_raise: with an invalid class BEAM falls through to the next instruction.
  raiseExceptionFromRegisters(registers) {
    const erlangClass = registers[0];
    if (!isAtom(erlangClass) || !['error', 'exit', 'throw'].includes(Symbol.keyFor(erlangClass))) return;
    this.raiseException(erlangClass, registers[1], this.buildStacktrace(registers[2] ?? nil));
  }

  pushExceptionHandler(pid, handler) {
    const process = this.#pidProcesses.get(pid);
    if (!process) this.raiseError(this.atom('badarg'));
    if (!process.exceptionHandlers) process.exceptionHandlers = [];
    process.exceptionHandlers.push({...handler, depth: process.continuations.length});
  }

  popExceptionHandler(pid) {
    const process = this.#pidProcesses.get(pid);
    if (process?.exceptionHandlers) process.exceptionHandlers.pop();
  }

  float(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('float must be a finite number');
    }
    return Object.freeze([FLOAT, value]);
  }

  floatValue(value) {
    if (!floats.has(value)) throw new TypeError('expected Erlang float');
    return floats.get(value);
  }

  nil() {
    return nil;
  }

  cons(head, tail) {
    if (!isTerm(head) || !isTerm(tail)) throw new TypeError('cons requires Erlang terms');
    return Object.freeze([CONS, [head, tail]]);
  }

  listHead(value) {
    const cell = consValue(value);
    if (!cell) throw new TypeError('expected nonempty Erlang list');
    return cell[0];
  }

  listTail(value) {
    const cell = consValue(value);
    if (!cell) throw new TypeError('expected nonempty Erlang list');
    return cell[1];
  }

  tuple(elements) {
    if (!Array.isArray(elements)) throw new TypeError('tuple requires an array of Erlang terms');
    const copy = Array.from(elements);
    if (copy.some(value => !isTerm(value))) throw new TypeError('tuple requires an array of Erlang terms');
    return Object.freeze([TUPLE, copy]);
  }

  tupleSize(value) {
    const elements = tuples.get(value);
    if (!elements) throw new TypeError('expected Erlang tuple');
    return elements.length;
  }

  tupleElement(value, index) {
    const elements = tuples.get(value);
    if (!elements) throw new TypeError('expected Erlang tuple');
    if (!Number.isSafeInteger(index) || index < 1 || index > elements.length) {
      throw new RangeError('invalid tuple index');
    }
    return elements[index - 1];
  }

  guardListTuple(op, ...args) {
    const arity = op === 'element' ? 2 : 1;
    if (!['hd', 'tl', 'length', 'tuple_size', 'element', 'list_to_tuple', 'tuple_to_list'].includes(op) ||
        args.length !== arity) {
      throw new Error(`invalid list or tuple BIF: ${op}/${args.length}`);
    }
    for (const value of args) termType(value);
    if (op === 'hd' || op === 'tl') {
      const cell = consValue(args[0]);
      return cell ? cell[op === 'hd' ? 0 : 1] : null;
    }
    if (op === 'length') {
      let value = args[0];
      let length = 0n;
      while (isCons(value)) {
        value = consValue(value)[1];
        length += 1n;
      }
      return value === nil ? length : null;
    }
    if (op === 'list_to_tuple') {
      let value = args[0];
      const elements = [];
      while (isCons(value)) {
        const [head, tail] = consValue(value);
        elements.push(head);
        value = tail;
      }
      return value === nil ? this.tuple(elements) : null;
    }
    const elements = tuples.get(args[op === 'element' ? 1 : 0]);
    if (!elements) return null;
    if (op === 'tuple_size') return BigInt(elements.length);
    if (op === 'tuple_to_list') {
      let result = nil;
      for (let i = elements.length - 1; i >= 0; i--) result = this.cons(elements[i], result);
      return result;
    }
    const position = args[0];
    if (typeof position !== 'bigint' || position < 1n || position > BigInt(elements.length)) return null;
    return elements[Number(position - 1n)];
  }

  bitstring(bytes, bitLength) {
    if (!Array.isArray(bytes) && !(bytes instanceof Uint8Array)) {
      throw new TypeError('bitstring requires an array or Uint8Array of bytes');
    }
    if (!Number.isSafeInteger(bitLength) || bitLength < 0 ||
        bytes.length !== Math.ceil(bitLength / 8)) {
      throw new RangeError('invalid bitstring length');
    }
    const values = Array.from(bytes);
    if (values.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new TypeError('bitstring requires bytes in the range 0..255');
    }
    const copy = Uint8Array.from(values);
    if (bitLength % 8) copy[copy.length - 1] &= (0xff << (8 - bitLength % 8)) & 0xff;
    return Object.freeze([BITSTRING, [copy, bitLength]]);
  }

  isBitstring(value) {
    return bitstrings.has(value);
  }

  bitstringSize(value) {
    const bits = bitstrings.get(value);
    if (!bits) throw new TypeError('expected Erlang bitstring');
    return bits[1];
  }

  bitstringBytes(value) {
    const bits = bitstrings.get(value);
    if (!bits) throw new TypeError('expected Erlang bitstring');
    return bits[0].slice();
  }

  guardBitstringBif(op, ...args) {
    if (!((op === 'bit_size' || op === 'byte_size') && args.length === 1) &&
        !(op === 'binary_part' && (args.length === 2 || args.length === 3))) {
      throw new Error(`invalid bitstring BIF: ${op}/${args.length}`);
    }
    if (op !== 'binary_part' && args[0]?.[0] === MATCH_CONTEXT) {
      // OTP sizes a match context by the bits that remain unmatched.
      const {size, position} = args[0][1];
      return BigInt(op === 'bit_size' ? size - position : Math.ceil((size - position) / 8));
    }
    for (const value of args) termType(value);
    if (op !== 'binary_part') {
      const bits = bitstrings.get(args[0]);
      if (!bits) return null;
      return BigInt(op === 'bit_size' ? bits[1] : Math.ceil(bits[1] / 8));
    }
    if (args.length === 2) {
      const range = tuples.get(args[1]);
      return range && range.length === 2 ? this.guardBinaryPart(args[0], range[0], range[1]) : null;
    }
    return this.guardBinaryPart(args[0], args[1], args[2]);
  }

  guardBinaryPart(value, position, length) {
    const valueType = termType(value);
    const positionType = termType(position);
    const lengthType = termType(length);
    if (valueType !== 'bitstring' || positionType !== 'integer' || lengthType !== 'integer') return null;
    const [bytes, bitLength] = bitstrings.get(value);
    if (bitLength % 8 !== 0) return null;
    const end = position + length;
    const size = BigInt(bytes.length);
    if (position < 0n || position > size || end < 0n || end > size) return null;
    const start = length < 0n ? end : position;
    const stop = length < 0n ? position : end;
    const copy = bytes.slice(Number(start), Number(stop));
    return Object.freeze([BITSTRING, [copy, copy.length * 8]]);
  }

  bsStartMatch(value) {
    if (Array.isArray(value) && value[0] === MATCH_CONTEXT) return value;
    const bits = bitstrings.get(value);
    if (!bits) return null;
    return [MATCH_CONTEXT, {bytes: bits[0], size: bits[1], position: 0, source: value}];
  }

  bsEnsureAtLeast(context, bits, unit) {
    const remaining = context[1].size - context[1].position;
    return remaining >= bits && (remaining - bits) % unit === 0;
  }

  bsEnsureExactly(context, bits) {
    return context[1].size - context[1].position === bits;
  }

  bsReadInteger(context, size, flags) {
    const state = context[1];
    const value = decodeInteger(state.bytes, state.position, size, flags);
    state.position += size;
    return value;
  }

  bsReadBinary(context, size) {
    const state = context[1];
    const bytes = copyBits(state.bytes, state.position, size);
    state.position += size;
    return makeBitstring(bytes, size);
  }

  bsSkip(context, size) {
    context[1].position += size;
    return true;
  }

  bsGetTail(context) {
    const state = context[1];
    if (state.position === 0) return state.source;
    const remaining = state.size - state.position;
    return makeBitstring(copyBits(state.bytes, state.position, remaining), remaining);
  }

  bsGetPosition(context) {
    return BigInt(context[1].position);
  }

  bsSetPosition(context, position) {
    context[1].position = Number(position);
  }

  bsGetInteger(context, size, unit, flags) {
    const bits = segmentBits(size, unit);
    const state = context[1];
    if (bits === null || state.size - state.position < bits) return null;
    return this.bsReadInteger(context, bits, flags);
  }

  bsGetBinary(context, size, unit) {
    const state = context[1];
    const remaining = state.size - state.position;
    const bits = size === 'all' ? remaining : segmentBits(size, unit);
    if (bits === null || bits > remaining || (size === 'all' && remaining % unit !== 0)) return null;
    return this.bsReadBinary(context, bits);
  }

  bsSkipBits(context, size, unit) {
    const state = context[1];
    const remaining = state.size - state.position;
    const bits = size === 'all' ? remaining : segmentBits(size, unit);
    if (bits === null || bits > remaining || (size === 'all' && remaining % unit !== 0)) return false;
    state.position += bits;
    return true;
  }

  bsGetFloat(context, size, unit, flags) {
    const bits = segmentBits(size, unit);
    const state = context[1];
    if ((bits !== 16 && bits !== 32 && bits !== 64) || state.size - state.position < bits) return null;
    const bytes = [];
    for (let i = 0; i < bits / 8; i++) bytes.push(readBitsNumber(state.bytes, state.position + i * 8, 8));
    if (flags & BS_LITTLE) bytes.reverse();
    const view = new DataView(Uint8Array.from(bytes).buffer);
    let value;
    if (bits === 64) value = view.getFloat64(0);
    else if (bits === 32) value = view.getFloat32(0);
    else {
      const half = view.getUint16(0);
      const exponent = (half >> 10) & 0x1f;
      const fraction = half & 0x3ff;
      const sign = half & 0x8000 ? -1 : 1;
      value = exponent === 0 ? sign * fraction * 2 ** -24
        : exponent === 31 ? NaN : sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
    }
    if (!Number.isFinite(value)) return null;
    state.position += bits;
    return this.float(value);
  }

  bsGetUtf(context, type, flags) {
    const decoded = decodeUtf(context[1], type, flags);
    if (decoded === null) return null;
    context[1].position += decoded[1];
    return BigInt(decoded[0]);
  }

  bsMatchString(context, bits, bytes) {
    const state = context[1];
    if (state.size - state.position < bits) return false;
    for (let i = 0; i < bits; i += 8) {
      const count = Math.min(8, bits - i);
      if (readBitsNumber(state.bytes, state.position + i, count) !== bytes[i >> 3] >> (8 - count)) return false;
    }
    state.position += bits;
    return true;
  }

  // bs_init_writable: an empty binary whose buffer reserves the size hint (in
  // bytes) so private appends fill it in place, as BEAM's writable binaries do.
  bsInitWritable(hint) {
    const capacity = typeof hint === 'bigint' && hint >= 0n ? Number(hint < 1n << 24n ? hint : 1n << 24n) : 256;
    const buffer = new ArrayBuffer(capacity);
    writableBuffers.set(buffer, 0);
    reservedBuffers.add(buffer);
    return makeBitstring(new Uint8Array(buffer, 0, 0), 0);
  }

  bsCreateFailed() {
    const reason = segmentSystemLimit ? 'system_limit' : 'badarg';
    const failure = segmentFailure;
    segmentSystemLimit = false;
    segmentFailure = null;
    const error = new ErlangError(this.atom(reason), 'error');
    if (failure) {
      const [segment, type, kind, value] = failure;
      error.callerInfo = this.tuple([this.atom('error_info'), this.map([
        [this.atom('cause'), this.tuple([BigInt(segment), this.atom(type), this.atom(kind), value])],
        [this.atom('module'), this.atom('erl_erts_errors')],
        [this.atom('function'), this.atom('format_bs_fail')]])]);
    }
    throw error;
  }

  // The allocated size reported by erts_debug binary_info.
  binaryCapacity(value) {
    const bits = bitstrings.get(value);
    if (!bits) return null;
    return reservedBuffers.has(bits[0].buffer) ? bits[0].buffer.byteLength : Math.ceil(bits[1] / 8);
  }

  // Segments are [type, unit, flags, value, size]; size is a bigint,
  // 'all' or null. Returns null when construction fails.
  bsCreate(segments) {
    segmentSystemLimit = false;
    segmentFailure = null;
    let writer;
    let writable = false;
    let first = 0;
    let used;
    let partial;
    const head = segments[0];
    if (head && (head[0] === 'append' || head[0] === 'private_append')) {
      const bits = bitstrings.get(head[3]);
      if (!bits || bits[1] % head[1] !== 0) {
        segmentFailure = [head[5], 'binary', bits ? 'unit' : 'type', head[3]];
        return null;
      }
      const [bytes, length] = bits;
      writable = true;
      used = writableBuffers.get(bytes.buffer);
      if (used === bytes.byteOffset + bytes.length) {
        // A partial last byte is shared with the source; restore it on failure.
        if (length % 8 !== 0) partial = [used - 1, bytes[bytes.length - 1]];
        writer = new BitWriter(0, bytes.buffer, bytes.byteOffset, length);
      } else {
        used = undefined;
        writer = new BitWriter(Math.max(64, bytes.length * 2));
        writer.copyBits(bytes, 0, length);
        if (length >= 8192) this.chargeReductions(length >>> 13);
      }
      first = 1;
    } else {
      writer = new BitWriter(16);
    }
    const original = writer.buffer;
    const fail = (segment, error, value) => {
      segmentFailure = [segment[5], segment[0] === 'string' ? 'binary' : segment[0], error, value];
      if (used !== undefined) {
        new Uint8Array(original).fill(0, used, Math.min(original.byteLength,
          writer.start + Math.ceil(writer.bits / 8)));
        if (partial) new Uint8Array(original)[partial[0]] = partial[1];
      }
      return null;
    };
    for (let i = first; i < segments.length; i++) {
      const segment = segments[i];
      const [type, unit, flags, value, size] = segment;
      if (type === 'integer') {
        const bits = segmentBits(size, unit);
        if (bits === null) return fail(segment, 'size', size);
        if (typeof value !== 'bigint') return fail(segment, 'type', value);
        writer.writeInteger(value, bits, flags);
      } else if (type === 'binary' || type === 'string') {
        let bits = null;
        if (size !== 'all') {
          bits = segmentBits(size, unit);
          if (bits === null) return fail(segment, 'size', size);
        }
        const source = bitstrings.get(value);
        if (!source) return fail(segment, 'type', value);
        if (size === 'all') {
          if (source[1] % unit !== 0) return fail(segment, 'unit', value);
          bits = source[1];
        } else if (bits > source[1]) {
          return fail(segment, 'short', value);
        }
        writer.copyBits(source[0], 0, bits);
        if (bits >= 8192) this.chargeReductions(bits >>> 13);
      } else if (type === 'float') {
        const bits = segmentBits(size, unit);
        if (bits === null) return fail(segment, 'size', size);
        const number = typeof value === 'bigint' ? Number(value) : floats.get(value);
        if (number === undefined) return fail(segment, 'type', value);
        if (bits !== 16 && bits !== 32 && bits !== 64) return fail(segment, 'invalid', size);
        if (!Number.isFinite(number)) return fail(segment, 'no_float', value);
        const view = new DataView(new ArrayBuffer(8));
        if (bits === 64) view.setFloat64(0, number);
        else if (bits === 32) view.setFloat32(0, number);
        else view.setUint16(0, halfFloatBits(number));
        const bytes = Array.from(new Uint8Array(view.buffer, 0, bits / 8));
        writer.writeBytes(flags & BS_LITTLE ? bytes.reverse() : bytes);
      } else if (type === 'utf8' || type === 'utf16' || type === 'utf32') {
        const bytes = encodeUtf(value, type, flags);
        if (bytes === null) return fail(segment, 'type', value);
        writer.writeBytes(bytes);
      } else {
        throw new Error(`unsupported binary segment type: ${type}`);
      }
    }
    const result = writer.finish(writable);
    if (head && head[0] === 'private_append') {
      // BEAM private append updates the uniquely owned accumulator in place.
      const source = bitstrings.get(head[3]);
      source[0] = result[1][0];
      source[1] = result[1][1];
      return head[3];
    }
    return result;
  }

  // Runs a BIF from compiled guard or body code; only BIFs that return a value directly are allowed.
  callBif(name, args, pid) {
    const bif = callableBifs.get(JSON.stringify([name, args.length]));
    if (!bif) throw new Error(`undefined or unsupported function: erlang:${name}/${args.length}`);
    try {
      const action = bif.run(this, args, undefined, {remaining: 1}, pid);
      if (action.type !== 'return') throw new Error(`BIF erlang:${name}/${args.length} cannot run inline`);
      return action.value;
    } catch (error) {
      if (error instanceof ErlangError && error.stack === nil && error.bifFrame === undefined &&
          !['error', 'exit', 'throw', 'raise', 'nif_error'].includes(name)) {
        error.bifFrame = this.tuple([this.atom('erlang'), this.atom(name), listFromArray(args),
          this.#errorInfoLocation('erlang')]);
      }
      throw error;
    }
  }

  guardBif(name, args, pid) {
    try {
      return this.callBif(name, args, pid);
    } catch (error) {
      if (error instanceof ErlangError) return null;
      throw error;
    }
  }

  updateRecord(record, updates) {
    const elements = tuples.get(record);
    if (!elements) this.raiseError(this.tuple([this.atom('badrecord'), record]));
    const copy = elements.slice();
    for (const [position, value] of updates) copy[position - 1] = value;
    return this.tuple(copy);
  }

  isMatchContext(value) {
    return Array.isArray(value) && value[0] === MATCH_CONTEXT;
  }

  read(registers, index) {
    if (!(index in registers)) throw new Error(`uninitialized x register ${index}`);
    return registers[index];
  }

  readF(registers, index) {
    if (!(index in registers)) throw new Error(`uninitialized floating-point register ${index}`);
    return registers[index];
  }

  args(registers, arity) {
    const args = new Array(arity);
    for (let index = 0; index < arity; index++) {
      if (!(index in registers)) throw new Error(`uninitialized x register ${index}`);
      args[index] = registers[index];
    }
    return args;
  }

  readY(stack, index) {
    if (!stack || index >= stack.length || !(index in stack)) {
      throw new Error(`uninitialized y register ${index}`);
    }
    return stack[index];
  }

  writeY(stack, index, value) {
    if (!stack || index >= stack.length) throw new Error(`invalid y register ${index}`);
    stack[index] = value;
  }

  allocate(stack, size) {
    if (stack !== null) throw new Error('stack frame already allocated');
    return new Array(size);
  }

  deallocate(stack, size) {
    if (!stack || stack.length !== size) throw new Error('invalid stack deallocation');
    return null;
  }

  initYregs(stack, indexes) {
    if (!stack || !Array.isArray(indexes) || indexes.length === 0 ||
        indexes.some((index, i) => !Number.isInteger(index) || index < 0 ||
          index >= stack.length || (i > 0 && index <= indexes[i - 1]))) {
      throw new Error('invalid y register initialization');
    }
    for (const index of indexes) stack[index] = nil;
  }

  trim(stack, count, remaining) {
    if (!stack || !Number.isInteger(count) || count < 0 ||
        !Number.isInteger(remaining) || remaining < 0 ||
        count + remaining !== stack.length) {
      throw new Error('invalid stack trim');
    }
    return stack.slice(count);
  }

  checkInteger(value) {
    return checkInteger(value);
  }

  guardArithmetic(op, left, right) {
    const unary = ['pos', 'neg', 'abs', 'trunc', 'round', 'floor', 'ceil', 'float', 'bnot'].includes(op);
    if ((!unary && !['+', '-', '*', '/', 'band', 'bor', 'bxor', 'div', 'rem'].includes(op)) ||
        unary !== (right === undefined)) {
      throw new Error(`invalid guard arithmetic operation: ${op}`);
    }
    const leftType = termType(left);
    const rightType = unary ? undefined : termType(right);
    if (activeSlice !== null && ((leftType === 'integer' && !isSmallInteger(left)) ||
        (rightType === 'integer' && !isSmallInteger(right)))) {
      chargeBigArithmetic(op, left, rightType === 'integer' ? right : undefined);
    }
    if (['band', 'bor', 'bxor', 'bnot', 'div', 'rem'].includes(op)) {
      if (leftType !== 'integer' || (!unary && rightType !== 'integer')) return null;
      switch (op) {
        case 'band': return left & right;
        case 'bor': return left | right;
        case 'bxor': return checkInteger(left ^ right);
        case 'bnot': return checkInteger(~left);
        case 'div': return right === 0n ? null : left / right;
        case 'rem': return right === 0n ? null : left % right;
      }
    }
    if ((leftType !== 'integer' && leftType !== 'float') ||
        (rightType !== undefined && rightType !== 'integer' && rightType !== 'float')) return null;

    if (op === 'pos') return leftType === 'float' ? this.float(0 + floats.get(left)) : left;

    if (op === 'float') {
      if (leftType === 'float') return left;
      const value = Number(left);
      return Number.isFinite(value) ? this.float(value) : null;
    }

    if (op !== '/' && leftType === 'integer' && (unary || rightType === 'integer')) {
      switch (op) {
        case 'neg': return -left;
        case 'abs': return left < 0n ? -left : left;
        case 'trunc':
        case 'round':
        case 'floor':
        case 'ceil': return left;
        case '+': return checkInteger(left + right);
        case '-': return checkInteger(left - right);
        case '*': return checkInteger(left * right);
      }
    }

    const a = leftType === 'integer' ? Number(left) : floats.get(left);
    const b = rightType === 'integer' ? Number(right) : floats.get(right);
    if (!Number.isFinite(a) || (!unary && !Number.isFinite(b)) ||
        (op === '/' && b === 0)) return null;
    if (op === 'trunc') return BigInt(Math.trunc(a));
    if (op === 'floor') return BigInt(Math.floor(a));
    if (op === 'ceil') return BigInt(Math.ceil(a));
    if (op === 'round') {
      const truncated = Math.trunc(a);
      const integer = BigInt(truncated);
      return Math.abs(a - truncated) >= 0.5 ? integer + (a < 0 ? -1n : 1n) : integer;
    }
    let result;
    switch (op) {
      case 'neg': result = -a; break;
      case 'abs': result = Math.abs(a); break;
      case '+': result = a + b; break;
      case '-': result = a - b; break;
      case '*': result = a * b; break;
      case '/': result = a / b; break;
    }
    return Number.isFinite(result) ? this.float(result) : null;
  }

  equalExact(left, right) {
    const pending = [[left, right]];
    while (pending.length) {
      const [a, b] = pending.pop();
      const type = termType(a);
      if (type !== termType(b)) return false;
      if (a === b) continue;
      if (type === 'float') {
        if (!Object.is(floats.get(a), floats.get(b))) return false;
      } else if (type === 'cons') {
        const [ah, at] = consValue(a);
        const [bh, bt] = consValue(b);
        pending.push([at, bt], [ah, bh]);
      } else if (type === 'map') {
        const mapEntries = maps.get(a);
        const otherEntries = maps.get(b);
        if (mapEntries.length !== otherEntries.length) return false;
        for (let i = mapEntries.length - 1; i >= 0; i--) {
          pending.push([mapEntries[i][1], otherEntries[i][1]], [mapEntries[i][0], otherEntries[i][0]]);
        }
      } else if (type === 'tuple') {
        const elements = tuples.get(a);
        const otherElements = tuples.get(b);
        if (elements.length !== otherElements.length) return false;
        for (let i = elements.length - 1; i >= 0; i--) {
          pending.push([elements[i], otherElements[i]]);
        }
      } else if (type === 'fun') {
        const x = funs.get(a);
        const y = funs.get(b);
        if (x.id === y.id) continue;
        if (Boolean(x.external) !== Boolean(y.external) || x.module !== y.module || x.name !== y.name ||
            x.arity !== y.arity || x.environment.length !== y.environment.length) return false;
        for (let i = x.environment.length - 1; i >= 0; i--) pending.push([x.environment[i], y.environment[i]]);
      } else if (type === 'bitstring') {
        if (compareBitstrings(a, b) !== 0) return false;
      } else if (type === 'pid' || type === 'reference') {
        if (a[1] !== b[1]) return false;
      } else {
        return false;
      }
    }
    return true;
  }

  equalNumeric(left, right) {
    return this.compare(left, right) === 0;
  }

  compare(left, right) {
    if (left === right) return 0;
    if (typeof left === 'bigint' && typeof right === 'bigint') return left < right ? -1 : 1;
    const rank = COMPARE_RANK;
    const pending = [[left, right]];
    while (pending.length) {
      const [a, b] = pending.pop();
      const aType = termType(a);
      const bType = termType(b);
      if (rank[aType] !== rank[bType]) return rank[aType] < rank[bType] ? -1 : 1;
      if (aType === 'integer' || aType === 'float') {
        const x = aType === 'float' ? floats.get(a) : a;
        const y = bType === 'float' ? floats.get(b) : b;
        // BigInt/Number relational comparison does not round the BigInt to Number.
        if (x < y) return -1;
        if (x > y) return 1;
      } else if (aType === 'host_handle') {
        const x = hostHandles.get(a).id;
        const y = hostHandles.get(b).id;
        if (x !== y) return x < y ? -1 : 1;
      } else if (aType === 'pid') {
        const x = pids.get(a);
        const y = pids.get(b);
        if (x !== y) return x < y ? -1 : 1;
      } else if (aType === 'reference') {
        const x = references.get(a);
        const y = references.get(b);
        if (x !== y) return x < y ? -1 : 1;
      } else if (aType === 'fun') {
        const x = funs.get(a);
        const y = funs.get(b);
        if (x.id === y.id) continue;
        if (Boolean(x.external) !== Boolean(y.external)) return x.external ? 1 : -1;
        const order = this.compare(Symbol.for(x.module), Symbol.for(y.module)) ||
          this.compare(Symbol.for(x.name), Symbol.for(y.name)) || x.arity - y.arity ||
          x.environment.length - y.environment.length;
        if (order !== 0) return order < 0 ? -1 : 1;
        for (let i = x.environment.length - 1; i >= 0; i--) pending.push([x.environment[i], y.environment[i]]);
      } else if (aType === 'atom') {
        if (a !== b) return compareCodePoints(Symbol.keyFor(a), Symbol.keyFor(b));
      } else if (aType === 'cons' && a !== b) {
        const [ah, at] = consValue(a);
        const [bh, bt] = consValue(b);
        pending.push([at, bt], [ah, bh]);
      } else if (aType === 'map' && a !== b) {
        const x = maps.get(a);
        const y = maps.get(b);
        if (x.length !== y.length) return x.length < y.length ? -1 : 1;
        const xs = x;
        const ys = y;
        for (let i = 0; i < xs.length; i++) {
          const keyOrder = compareExact(this, xs[i][0], ys[i][0]);
          if (keyOrder !== 0) return keyOrder;
        }
        for (let i = 0; i < xs.length; i++) {
          const valueOrder = this.compare(xs[i][1], ys[i][1]);
          if (valueOrder !== 0) return valueOrder;
        }
      } else if (aType === 'tuple' && a !== b) {
        const x = tuples.get(a);
        const y = tuples.get(b);
        if (x.length !== y.length) return x.length < y.length ? -1 : 1;
        for (let i = x.length - 1; i >= 0; i--) pending.push([x[i], y[i]]);
      } else if (aType === 'bitstring' && a !== b) {
        const order = compareBitstrings(a, b);
        if (order !== 0) return order;
      }
    }
    return 0;
  }

  isType(type, value) {
    const context = Array.isArray(value) && value[0] === MATCH_CONTEXT;
    const actual = context ? 'bitstring' : termType(value);
    switch (type) {
      case 'is_integer':
        return actual === 'integer';
      case 'is_number': return actual === 'integer' || actual === 'float';
      case 'is_atom': return actual === 'atom';
      case 'is_boolean':
        return actual === 'atom' && (value === this.atom('true') || value === this.atom('false'));
      case 'is_float': return actual === 'float';
      case 'is_nil': return actual === 'nil';
      case 'is_list': return actual === 'nil' || actual === 'cons';
      case 'is_nonempty_list': return actual === 'cons';
      case 'is_tuple': return actual === 'tuple';
      case 'is_pid': return actual === 'pid';
      case 'is_reference': return actual === 'reference';
      case 'is_port': return false;
      case 'is_function': return actual === 'fun';
      case 'is_fun': return actual === 'fun';
      case 'is_map': return actual === 'map';
      case 'is_binary':
        return actual === 'bitstring' &&
          (context ? value[1].size - value[1].position : bitstrings.get(value)[1]) % 8 === 0;
      case 'is_bitstr':
      case 'is_bitstring': return actual === 'bitstring';
      default: throw new Error(`unsupported type test: ${type}`);
    }
  }

  registerModule(version, name, functions, {onLoad, atoms = [], locations, moduleInfo} = {}) {
    if (version !== 26) {
      throw new Error(`unsupported runtime ABI ${version}`);
    }
    existingAtoms.add(name);
    for (const atom of atoms) existingAtoms.add(atom);
    if (this.modules.has(name)) throw new Error(`module already registered: ${name}`);
    const table = new Map();
    for (const fn of functions) {
      const key = JSON.stringify([fn.name, fn.arity]);
      if (table.has(key)) throw new Error(`duplicate function: ${name}:${fn.name}/${fn.arity}`);
      table.set(key, fn);
    }
    for (const [bifName, arity, run] of moduleBifs.get(name) ?? []) {
      const key = JSON.stringify([bifName, arity]);
      table.set(key, {...moduleBifEntry(bifName, arity, run), exported: table.get(key)?.exported ?? true});
    }
    for (const arity of [0, 1]) {
      const key = JSON.stringify(['module_info', arity]);
      if (!table.has(key)) {
        table.set(key, {
          name: 'module_info', arity, exported: true,
          run: (rt, args) => ({type: 'return', value: rt.#moduleInfo(name, arity, args)}),
        });
      }
    }
    if (onLoad !== undefined && (typeof onLoad !== 'string' || !table.has(JSON.stringify([onLoad, 0])))) {
      throw new TypeError('onLoad must name a zero-arity function in the module');
    }
    this.modules.set(name, table);
    if (Array.isArray(locations)) this.#locations.set(name, locations);
    else this.#locations.delete(name);
    if (typeof moduleInfo === 'function') this.#moduleInfoData.set(name, moduleInfo);
    else this.#moduleInfoData.delete(name);
    if (onLoad !== undefined) this.#onLoads.set(name, onLoad);
  }

  // Modules come from the module root; the OTP modules bundled with the
  // runtime (runtime/otp/lib) are the fallback.
  async #importModule(name) {
    if (nativeModules.has(name)) return {register: rt => rt.registerModule(26, name, [])};
    const url = new URL(`${encodeURIComponent(name)}.mjs`, this.#moduleBaseURL).href;
    if (!bundledModules.has(name)) return import(url);
    try {
      return await import(url);
    } catch (error) {
      try {
        return await import(new URL(`./otp/lib/${name}.mjs`, import.meta.url).href);
      } catch {
        throw error;
      }
    }
  }

  loadModule(name) {
    if (typeof name !== 'string' || !name) throw new TypeError('module name must be a nonempty string');
    if (this.#moduleLoads.has(name)) return this.#moduleLoads.get(name);
    if (this.modules.has(name) && !this.#onLoads.has(name)) return Promise.resolve();
    return this.#load(name, () => this.#importModule(name));
  }

  // Removes the current code of a module, as code:delete/1 does. Running
  // processes keep the functions they already reference.
  deleteModule(name) {
    if (!this.modules.has(name) || nativeModules.has(name) || name === 'erlang') return false;
    this.modules.delete(name);
    this.#locations.delete(name);
    this.#moduleInfoData.delete(name);
    this.#onLoads.delete(name);
    for (const key of this.#nifLoads.keys()) {
      if (JSON.parse(key)[0] === name) this.#nifLoads.delete(key);
    }
    return true;
  }

  // Loads a module from BEAM code by running the Beam2JS compiler (Erlang code
  // served like any other module) inside this runtime. Resolves to null or an
  // error reason atom name.
  async loadBinary(name, beam) {
    if (this.#moduleLoads.has(name)) await this.#moduleLoads.get(name).catch(() => {});
    const result = await this.invokeAsync('beam2js', 'compile_binary', [beam]);
    const [tag, value] = tuples.get(result) ?? [];
    if (tag !== this.atom('ok') || !bitstrings.has(value)) return 'badfile';
    const source = this.bitstringBytes(value);
    const text = new TextDecoder().decode(source);
    const declared = text.match(/runtime\.registerModule\(26, ("(?:[^"\\]|\\.)*")/);
    if (!declared || JSON.parse(declared[1]) !== name) return 'badfile';
    let binaryText = '';
    for (let i = 0; i < source.length; i += 0x8000) {
      binaryText += String.fromCharCode(...source.subarray(i, i + 0x8000));
    }
    const url = `data:text/javascript;base64,${btoa(binaryText)}`;
    const previous = this.modules.get(name);
    this.deleteModule(name);
    try {
      await this.#load(name, () => import(url));
    } catch (error) {
      if (previous && !this.modules.has(name)) this.modules.set(name, previous);
      if (error.cause?.erlangClass) throw error.cause;
      return 'on_load_failure';
    }
    return null;
  }

  #load(name, importer) {
    const loading = Promise.resolve().then(async () => {
      try {
        if (!this.modules.has(name)) {
          const source = await importer();
          if (typeof source.register !== 'function') throw new TypeError(`module ${name} has no register function`);
          await source.register(this);
          if (!this.modules.has(name)) throw new Error(`module ${name} did not register itself`);
        }
        const onLoad = this.#onLoads.get(name);
        if (onLoad !== undefined) {
          const handle = this.spawnProcess(name, onLoad, []);
          const process = this.#processes.get(handle);
          process.external = false;
          process.initializingModule = name;
          const result = await handle.result;
          if (result !== this.atom('ok')) {
            const detail = tuples.get(tuples.get(result)?.[1]);
            const message = detail?.[0] === this.atom('load_failed') && bitstrings.has(detail[1])
              ? `: ${new TextDecoder().decode(this.bitstringBytes(detail[1]))}` : '';
            throw new Error(`on_load failed for module ${name}${message}`);
          }
          this.#onLoads.delete(name);
        }
      } catch (error) {
        this.modules.delete(name);
        this.#onLoads.delete(name);
        for (const key of this.#nifLoads.keys()) {
          if (JSON.parse(key)[0] === name) this.#nifLoads.delete(key);
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`cannot load module ${name}: ${message}`, {cause: error});
      } finally {
        this.#moduleLoads.delete(name);
        this.#moduleWaits.delete(name);
      }
    });
    this.#moduleLoads.set(name, loading);
    return loading;
  }

  invokeAsync(module, name, args) {
    return this.spawnProcess(module, name, args).result;
  }

  #loadDependency(process, module) {
    const parent = process.initializingModule;
    if (parent !== undefined) {
      for (let dependency = module; dependency !== undefined; dependency = this.#moduleWaits.get(dependency)) {
        if (dependency === parent) throw new Error(`circular on_load dependency: ${parent} -> ${module}`);
      }
      this.#moduleWaits.set(parent, module);
    }
    return this.loadModule(module).finally(() => {
      if (parent !== undefined) this.#moduleWaits.delete(parent);
    });
  }

  #nifName(term) {
    const points = [];
    while (isCons(term)) {
      const [point, tail] = consValue(term);
      if (typeof point !== 'bigint' || point < 0n || point > 0x10ffffn ||
          point >= 0xd800n && point <= 0xdfffn) this.raiseError(this.atom('badarg'));
      points.push(String.fromCodePoint(Number(point)));
      term = tail;
    }
    if (term !== nil || points.length === 0) this.raiseError(this.atom('badarg'));
    const name = points.join('');
    if (name.includes('\0')) this.raiseError(this.atom('badarg'));
    return name;
  }

  #loadNif(module, name, info) {
    const key = JSON.stringify([module, name]);
    if (this.#nifLoads.has(key)) return this.#nifLoads.get(key);
    const loading = Promise.resolve().then(async () => {
      const table = this.modules.get(module);
      if (!table) throw new Error('load_nif requires a calling Erlang module');
      const path = name.split('/').map(encodeURIComponent).join('/');
      let source;
      try {
        source = await import(new URL(`${path}.nif.mjs`, this.#moduleBaseURL).href);
      } catch (error) {
        if (!['dom', 'http', 'crypto'].includes(name)) throw error;
        source = await import(new URL(`./otp/lib/${encodeURIComponent(name)}.nif.mjs`, import.meta.url).href);
      }
      if (typeof source.nif !== 'function') throw new TypeError(`NIF ${name} has no nif function`);
      const functions = await source.nif(this, info);
      if (!Array.isArray(functions)) throw new TypeError('nif must return an array of functions');
      const replacements = new Map();
      for (const fn of functions) {
        if (!fn || typeof fn.name !== 'string' || !Number.isSafeInteger(fn.arity) ||
            fn.arity < 0 || typeof fn.run !== 'function') throw new TypeError('invalid NIF function');
        const fnKey = JSON.stringify([fn.name, fn.arity]);
        const original = table.get(fnKey);
        if (!original) throw new Error(`NIF target does not exist: ${module}:${fn.name}/${fn.arity}`);
        if (replacements.has(fnKey)) throw new Error(`duplicate NIF function: ${fn.name}/${fn.arity}`);
        replacements.set(fnKey, {...original, run: fn.run});
      }
      for (const [fnKey, fn] of replacements) table.set(fnKey, fn);
      this.#functionCache.delete(module);
      return this.atom('ok');
    }).catch(error => {
      this.#nifLoads.delete(key);
      const bytes = new TextEncoder().encode(error instanceof Error ? error.message : String(error));
      return this.tuple([this.atom('error'), this.tuple([
        this.atom('load_failed'), this.bitstring(bytes, bytes.length * 8),
      ])]);
    });
    this.#nifLoads.set(key, loading);
    return loading;
  }

  // A call to a missing function raises error:undef with the call on top of
  // the stacktrace; the message keeps the diagnostic for uncaught failures.
  #undefError(process, message, cause) {
    const call = this.tuple([this.atom(process.module), this.atom(process.name),
      listFromArray(process.args), this.nil()]);
    const error = new ErlangError(this.atom('undef'), 'error',
      this.cons(call, this.#callerStacktrace(process)));
    error.message = message;
    if (cause) error.cause = cause;
    return error;
  }

  #suspendForLoad(process, promise, resume) {
    if (!process.scheduled) throw new Error('synchronous invocation cannot load code; use invokeAsync or loadModule');
    promise.then(value => {
      if (!this.#livePids.has(process.pid)) return;
      if (resume) process.resumedAction = {type: 'return', value};
      process.status = 'runnable';
      this.#enqueue(process);
    }, error => {
      if (!this.#livePids.has(process.pid)) return;
      process.startError = error;
      process.status = 'runnable';
      this.#enqueue(process);
    });
    return {done: false, loading: true};
  }

  #moduleInfo(moduleName, arity, args) {
    // The erlang module is provided by the runtime's BIF registry and is not
    // imported as an ordinary module.
    const table = this.modules.get(moduleName) ?? (moduleName === 'erlang' ? new Map() : undefined);
    if (!table) this.raiseError(this.atom('badarg'));
    const exportedFunctions = [...table.values()];
    // Erlang's module is backed by the runtime BIF registry rather than by a
    // loaded BEAM module. Include those functions in module_info just as BEAM
    // modules include their exported functions; the shell uses this list for
    // function completion.
    if (moduleName === 'erlang') {
      for (const [key, bif] of callableBifs) {
        if (bif.exported && !table.has(key)) {
          const [name, functionArity] = JSON.parse(key);
          exportedFunctions.push({name, arity: functionArity, exported: true});
        }
      }
      for (const functionArity of [0, 1]) {
        const key = JSON.stringify(['module_info', functionArity]);
        if (!table.has(key)) exportedFunctions.push({name: 'module_info', arity: functionArity, exported: true});
      }
    }
    const exports = exportedFunctions
      .filter(fn => fn.exported)
      .sort((left, right) => this.compare(this.atom(left.name), this.atom(right.name)) ||
        left.arity - right.arity)
      .map(fn => this.tuple([this.atom(fn.name), BigInt(fn.arity)]));
    let result = this.nil();
    for (let i = exports.length - 1; i >= 0; i--) result = this.cons(exports[i], result);
    const data = new Map();
    const builder = this.#moduleInfoData.get(moduleName);
    for (const entry of builder ? listToArrayLocal(builder(this)) : []) {
      const [key, value] = tuples.get(entry);
      data.set(Symbol.keyFor(key), value);
    }
    const item = key => {
      switch (key) {
        case 'module': return this.atom(moduleName);
        case 'exports': return result;
        case 'attributes': return data.get('attributes') ?? this.nil();
        case 'compile': return data.get('compile') ?? this.nil();
        case 'md5': return data.get('md5') ?? this.bitstring(new Array(16).fill(0), 128);
        case 'native': return this.atom('false');
        case 'nifs': return this.nil();
        case 'functions': {
          const functions = data.get('functions');
          return functions ?? this.nil();
        }
      }
      return undefined;
    };
    if (arity === 1) {
      const key = args[0];
      const value = isAtom(key) ? item(Symbol.keyFor(key)) : undefined;
      if (value === undefined) this.raiseError(this.atom('badarg'));
      return value;
    }
    let all = this.nil();
    for (const key of ['md5', 'compile', 'attributes', 'exports', 'module'].filter(k => k === 'module' || k === 'exports' || data.size)) {
      all = this.cons(this.tuple([this.atom(key), item(key)]), all);
    }
    return all;
  }

  invoke(module, name, args) {
    const process = this.#newProcess(module, name, args);
    process.status = 'running';
    let failed = false;
    let failure;
    try {
      const result = this.#runProcess(process, Infinity);
      if (result.waiting) throw new Error('synchronous invocation cannot wait for a message');
      if (!result.done) throw new Error('unexpected yield in synchronous invocation');
      return result.value;
    } catch (error) {
      failed = true;
      failure = error;
      throw error;
    } finally {
      try {
        this.#finishProcess(process, 'completed');
      } catch (error) {
        if (failed) throw new AggregateError([failure, error], 'process and timer cleanup failed');
        throw error;
      }
    }
  }

  isProcessAlive(pid) {
    if (!isTerm(pid)) throw new TypeError('expected a supported Erlang term');
    if (!this.#localPids.has(pid)) this.raiseError(this.atom('badarg'));
    return this.#livePids.has(pid);
  }

  processInfo(pid, itemSpec) {
    if (!isTerm(pid) || !isTerm(itemSpec)) throw new TypeError('expected supported Erlang terms');
    if (!this.#localPids.has(pid)) this.raiseError(this.atom('badarg'));
    const list = itemSpec === nil || isCons(itemSpec);
    const items = [];
    if (list) {
      let cursor = itemSpec;
      while (isCons(cursor)) {
        const [item, tail] = consValue(cursor);
        items.push(item);
        cursor = tail;
      }
      if (cursor !== nil) this.raiseError(this.atom('badarg'));
    } else {
      items.push(itemSpec);
    }
    for (const item of items) {
      const pair = tuples.get(item);
      if (pair?.length === 2 && pair[0] === this.atom('dictionary')) continue;
      if (!isAtom(item) || !processInfoItems.has(Symbol.keyFor(item))) this.raiseError(this.atom('badarg'));
    }
    const process = this.#pidProcesses.get(pid);
    if (!process || process.status === 'completed' || process.status === 'failed') return this.atom('undefined');
    const mfa = (module, name, arity) => this.tuple([this.atom(module), this.atom(name), BigInt(arity)]);
    const pidList = set => listFromArray([...set]);
    const info = item => {
      const pair = tuples.get(item);
      if (pair) return this.tuple([item, this.#processDictionary(process, 'get', [pair[1]])]);
      switch (Symbol.keyFor(item)) {
        case 'registered_name':
          if (process.registeredName === undefined && !list) return nil;
          return this.tuple([item, process.registeredName ?? nil]);
        case 'status': return this.tuple([item, this.atom(process.status)]);
        case 'message_queue_len': return this.tuple([item, BigInt(process.mailbox.length)]);
        case 'messages': {
          let messages = nil;
          for (let i = process.mailbox.length - 1; i >= 0; i--) {
            messages = this.cons(process.mailbox.get(i), messages);
          }
          return this.tuple([item, messages]);
        }
        case 'dictionary': return this.tuple([item, this.#processDictionary(process, 'get', [])]);
        case 'current_function': {
          const stack = this.#currentStack(process);
          if (isCons(stack)) {
            const frame = this.listHead(stack);
            return this.tuple([item, this.tuple([this.tupleElement(frame, 1), this.tupleElement(frame, 2),
              this.tupleElement(frame, 3)])]);
          }
          return this.tuple([item, process.module === undefined ? this.atom('undefined')
            : mfa(process.module, process.name, process.fn?.arity ?? process.args?.length ?? 0)]);
        }
        case 'current_location': {
          const stack = this.#currentStack(process);
          if (isCons(stack)) return this.tuple([item, this.listHead(stack)]);
          return this.tuple([item, this.tuple([
            this.atom(process.module ?? 'undefined'), this.atom(process.name ?? 'undefined'),
            BigInt(process.fn?.arity ?? process.args?.length ?? 0), nil])]);
        }
        case 'current_stacktrace': return this.tuple([item, this.truncateStacktrace(this.#currentStack(process))]);
        case 'initial_call': return this.tuple([item, mfa(...process.initialCall)]);
        case 'links': return this.tuple([item, pidList(process.links)]);
        case 'monitors':
          return this.tuple([item, listFromArray([...process.monitors.values()].map(target =>
            this.tuple([this.atom('process'), target])))]);
        case 'monitored_by': return this.tuple([item, pidList(new Set(process.monitoredBy.values()))]);
        case 'trap_exit': return this.tuple([item, this.atom(process.trapExit ? 'true' : 'false')]);
        case 'group_leader': return this.tuple([item, process.groupLeader ?? this.#defaultGroupLeader()]);
        case 'error_handler':
        case 'priority':
        case 'message_queue_data':
          return this.tuple([item, process.flags[Symbol.keyFor(item)]]);
        case 'parent': return this.tuple([item, process.parent ?? this.atom('undefined')]);
        case 'label': return this.tuple([item, this.atom('undefined')]);
        case 'async_dist':
          return this.tuple([item, this.atom(process.flags.async_dist ? 'true' : 'false')]);
        case 'magic_ref':
        case 'trace':
          return this.tuple([item, Symbol.keyFor(item) === 'trace' ? 0n : this.atom('false')]);
        case 'sequential_trace_token':
        case 'binary':
        case 'last_calls':
        case 'suspending':
        case 'priority_messages':
          return this.tuple([item, Symbol.keyFor(item) === 'last_calls' ? this.atom('false') : nil]);
        case 'garbage_collection':
        case 'garbage_collection_info':
          return this.tuple([item, nil]);
        case 'backtrace': return this.tuple([item, this.bitstring(new Uint8Array(0), 0)]);
        case 'max_heap_size':
          return this.tuple([item, process.flags.max_heap_size ?? this.#maxHeapSize(0n)]);
        case 'fullsweep_after':
        case 'min_heap_size':
        case 'min_bin_vheap_size':
          return this.tuple([item, process.flags[Symbol.keyFor(item)]]);
        case 'reductions': return this.tuple([item, this.#reductions(process)]);
        default: return this.tuple([item, 0n]);
      }
    };
    if (!list) return info(items[0]);
    let result = nil;
    for (let i = items.length - 1; i >= 0; i--) result = this.cons(info(items[i]), result);
    return result;
  }

  spawnProcess(module, name, args) {
    const process = this.#newProcess(module, name, args);
    process.scheduled = true;
    const result = new Promise((resolve, reject) => {
      process.resolve = resolve;
      process.reject = reject;
    });
    const handle = Object.freeze({pid: process.pid, result});
    this.#processes.set(handle, process);
    this.#pidHandles.set(process.pid, handle);
    if (this.#distribution?.ready) {
      process.distributionRegistered = this.#distribution.registerProcess(process.pid);
    }
    this.#enqueue(process);
    return handle;
  }

  #registerDistributedProcesses() {
    for (const ref of this.#pidsById.values()) {
      const pid = ref.deref();
      if (!pid || !this.#localPids.has(pid) || !this.#livePids.has(pid)) continue;
      const process = this.#pidProcesses.get(pid);
      if (process?.scheduled) process.distributionRegistered = this.#distribution.registerProcess(pid);
    }
  }

  receiveDistributedMessage(toAddress, fromPid, message) {
    const toPid = this.#pidFromAddress(toAddress);
    if (pidNodeId(toPid[1]) !== this.#nodeId) throw new Error('distributed message addressed to another runtime');
    const process = this.#pidProcesses.get(toPid);
    if (process && this.#livePids.has(toPid)) this.#deliverMessage(process, message);
  }

  receiveDistributedRegistered(pid) {
    if (pidNodeId(pid[1]) !== this.#nodeId) throw new Error('registration acknowledgement for another runtime');
    const process = this.#pidProcesses.get(pid);
    if (process && this.#livePids.has(pid)) process.distributionRegistered = true;
  }

  receiveDistributedLink(toAddress, fromPid, linked) {
    const toPid = this.#pidFromAddress(toAddress);
    if (pidNodeId(toPid[1]) !== this.#nodeId) throw new Error('distributed link addressed to another runtime');
    const process = this.#pidProcesses.get(toPid);
    if (!process || !this.#livePids.has(toPid)) return;
    if (linked) process.links.add(fromPid);
    else process.links.delete(fromPid);
  }

  receiveDistributedMonitor(toAddress, fromPid, reference, active) {
    const toPid = this.#pidFromAddress(toAddress);
    if (pidNodeId(toPid[1]) !== this.#nodeId) throw new Error('distributed monitor addressed to another runtime');
    const process = this.#pidProcesses.get(toPid);
    if (!process || !this.#livePids.has(toPid)) return;
    if (active) process.monitoredBy.set(reference, fromPid);
    else process.monitoredBy.delete(reference);
  }

  receiveDistributedExit(toAddress, fromPid, reason) {
    const toPid = this.#pidFromAddress(toAddress);
    if (pidNodeId(toPid[1]) !== this.#nodeId) throw new Error('distributed exit addressed to another runtime');
    const process = this.#pidProcesses.get(toPid);
    if (!process || !this.#livePids.has(toPid)) return;
    process.links.delete(fromPid);
    this.#deliverExit(process, fromPid, reason);
  }

  receiveDistributedSignal(toAddress, fromPid, reason) {
    const toPid = this.#pidFromAddress(toAddress);
    if (pidNodeId(toPid[1]) !== this.#nodeId) throw new Error('distributed signal addressed to another runtime');
    const process = this.#pidProcesses.get(toPid);
    if (!process || !this.#livePids.has(toPid)) return;
    if (reason === this.atom('kill')) this.#terminateProcess(process, this.atom('killed'));
    else this.#deliverExit(process, fromPid, reason);
  }

  receiveDistributedDown(toAddress, reference, targetPid, reason) {
    const toPid = this.#pidFromAddress(toAddress);
    if (pidNodeId(toPid[1]) !== this.#nodeId) throw new Error('distributed monitor addressed to another runtime');
    const process = this.#pidProcesses.get(toPid);
    if (!process || !this.#livePids.has(toPid) || !process.monitors.has(reference)) return;
    if (process.monitors.get(reference) !== targetPid) return;
    process.monitors.delete(reference);
    const tag = process.monitorTags?.get(reference) ?? this.atom('DOWN');
    process.monitorTags?.delete(reference);
    if (process.aliases?.get(reference[1]) !== 'explicit_unalias') this.#removeAlias(reference);
    const priority = process.priorityAliases?.delete(reference[1]) ?? false;
    this.#deliverMessage(process,
      this.tuple([tag, reference, this.atom('process'), targetPid, reason]), priority);
  }

  distributionClosed() {
    const connection = this.#distribution;
    this.#distribution = undefined;
    if (connection && !connection.authenticated) this.#distributionUsed = false;
    const reason = this.atom('noconnection');
    for (const ref of this.#pidsById.values()) {
      const pid = ref.deref();
      if (!pid || !this.#localPids.has(pid) || !this.#livePids.has(pid)) continue;
      const process = this.#pidProcesses.get(pid);
      if (!process) continue;
      for (const [reference, targetPid] of [...process.monitors]) {
        if (pidNodeId(targetPid[1]) === this.#nodeId) continue;
        process.monitors.delete(reference);
        const tag = process.monitorTags?.get(reference) ?? this.atom('DOWN');
        process.monitorTags?.delete(reference);
        if (process.aliases?.get(reference[1]) !== 'explicit_unalias') this.#removeAlias(reference);
        const priority = process.priorityAliases?.delete(reference[1]) ?? false;
        this.#deliverMessage(process,
          this.tuple([tag, reference, this.atom('process'), targetPid, reason]), priority);
      }
      for (const targetPid of [...process.links]) {
        if (pidNodeId(targetPid[1]) !== this.#nodeId) {
          process.links.delete(targetPid);
          this.#deliverExit(process, targetPid, reason);
        }
      }
    }
  }

  #pidFromAddress(address) {
    if (!address || typeof address.node !== 'string' || !/^[0-9a-f]{32}$/.test(address.node) ||
        typeof address.id !== 'string' || !/^(0|[1-9]\d*)$/.test(address.id)) {
      throw new TypeError('invalid distributed PID address');
    }
    const nodeId = BigInt(`0x${address.node}`);
    const serial = BigInt(address.id);
    if (serial > (1n << 64n) - 1n) throw new RangeError('distributed PID exceeds identifier limit');
    return this.lookupPidNode(nodeId, serial);
  }

  onProcessExit(pid, cleanup) {
    if (!isTerm(pid) || !this.#localPids.has(pid)) this.raiseError(this.atom('badarg'));
    const process = this.#pidProcesses.get(pid);
    if (!process || !process.scheduled || !this.#livePids.has(pid) ||
        typeof cleanup !== 'function') this.raiseError(this.atom('badarg'));
    if (!process.cleanups) process.cleanups = new Set();
    process.cleanups.add(cleanup);
    let detached = false;
    return () => {
      if (detached) return;
      detached = true;
      process.cleanups?.delete(cleanup);
    };
  }

  setTrapExit(pid, trap) {
    if (!isTerm(pid) || !this.#localPids.has(pid)) this.raiseError(this.atom('badarg'));
    const process = this.#pidProcesses.get(pid);
    if (!process) this.raiseError(this.atom('noproc'));
    if (!isAtom(trap) || trap !== this.atom('true') && trap !== this.atom('false')) this.raiseError(this.atom('badarg'));
    const previous = process.trapExit ? this.atom('true') : this.atom('false');
    process.trapExit = trap === this.atom('true');
    return previous;
  }

  linkProcesses(leftPid, rightPid) {
    const left = this.#pidProcesses.get(leftPid);
    const right = this.#pidProcesses.get(rightPid);
    if (!left || !right) this.raiseError(this.atom('noproc'));
    left.links.add(rightPid);
    right.links.add(leftPid);
    return this.atom('true');
  }

  monitorProcess(monitorPid, targetPid) {
    const monitor = this.#pidProcesses.get(monitorPid);
    if (!monitor) this.raiseError(this.atom('badarg'));
    return this.#monitorProcess(monitor, this.atom('process'), targetPid);
  }

  sendExitSignal(fromPid, toPid, reason) {
    if (!isTerm(reason)) throw new TypeError('exit reason must be a supported Erlang term');
    const from = this.#pidProcesses.get(fromPid);
    const to = this.#pidProcesses.get(toPid);
    if (!from || !to) this.raiseError(this.atom('noproc'));
    this.#deliverExit(to, fromPid, reason);
  }

  terminateProcess(pid, reason) {
    if (!isTerm(reason)) throw new TypeError('exit reason must be a supported Erlang term');
    const process = this.#pidProcesses.get(pid);
    if (!process) this.raiseError(this.atom('noproc'));
    this.#terminateProcess(process, reason);
  }

  demonitorProcess(monitorPid, reference, options = false) {
    const monitor = this.#pidProcesses.get(monitorPid);
    if (!monitor) this.raiseError(this.atom('badarg'));
    return this.#demonitorProcess(monitor, reference, options === true ? this.cons(this.atom('flush'), nil) : nil);
  }

  processHandle(pid) {
    const handle = this.#pidHandles.get(pid);
    if (!handle) throw new TypeError('expected a scheduled process PID from this runtime');
    return handle;
  }

  registerProcess(name, pid) {
    const process = this.#pidProcesses.get(pid);
    if (!isAtom(name) || name === this.atom('undefined') || !process ||
        process.status === 'completed' || process.status === 'failed' ||
        this.#registered.has(name) || process.registeredName !== undefined) {
      this.raiseError(this.atom('badarg'));
    }
    this.#registered.set(name, process);
    process.registeredName = name;
    return this.atom('true');
  }

  unregisterProcess(name) {
    const process = this.#registered.get(name);
    if (!isAtom(name) || !process) this.raiseError(this.atom('badarg'));
    this.#registered.delete(name);
    process.registeredName = undefined;
    return this.atom('true');
  }

  whereisProcess(name) {
    if (!isAtom(name)) this.raiseError(this.atom('badarg'));
    return this.#registered.get(name)?.pid ?? this.atom('undefined');
  }

  registeredProcesses() {
    let names = nil;
    for (const name of this.#registered.keys()) names = this.cons(name, names);
    return names;
  }

  getProcessDictionary(pid, key) {
    const process = this.#pidProcesses.get(pid);
    if (!process || process.status !== 'running') throw new Error('process dictionary requires the running process');
    return this.#processDictionary(process, 'get', [key]);
  }

  #processDictionary(process, name, args) {
    if (!Array.isArray(args) || args.some(value => !isTerm(value)) ||
        !((name === 'get' || name === 'get_keys' || name === 'erase') && args.length <= 1 ||
          name === 'put' && args.length === 2)) {
      throw new TypeError('invalid process dictionary operation');
    }
    const entries = process.dictionary;
    if (name === 'get_keys') {
      let keys = nil;
      for (const [key, value] of entries) {
        if (args.length === 0 || this.equalExact(value, args[0])) keys = this.cons(key, keys);
      }
      return keys;
    }
    if (args.length === 0) {
      let pairs = nil;
      for (const [key, value] of entries) pairs = this.cons(this.tuple([key, value]), pairs);
      if (name === 'erase') process.dictionary = [];
      return pairs;
    }
    const index = entries.findIndex(([key]) => this.equalExact(key, args[0]));
    const previous = index < 0 ? this.atom('undefined') : entries[index][1];
    if (name === 'put') {
      if (index < 0) entries.push([args[0], args[1]]);
      else entries[index][1] = args[1];
    } else if (name === 'erase' && index >= 0) {
      entries.splice(index, 1);
    }
    return previous;
  }

  sendPidMessage(destination, message, priority = false, fromPid) {
    if (!isTerm(destination) || !isTerm(message)) throw new TypeError('expected supported Erlang terms');
    if (this.#localPids.has(destination)) {
      const process = this.#pidProcesses.get(destination);
      if (process) this.#deliverMessage(process, message);
      return message;
    }
    if (isAtom(destination)) {
      const process = this.#registered.get(destination);
      if (!process) this.raiseError(this.atom('badarg'));
      this.#deliverMessage(process, message);
      return message;
    }
    if (references.has(destination)) {
      const owner = this.#aliases.get(destination[1]);
      if (owner) {
        if (owner.aliases?.get(destination[1]) === 'reply_demonitor') {
          this.#removeAlias(destination);
          this.#demonitorProcess(owner, destination, nil);
        }
        this.#deliverMessage(owner, message, priority && owner.priorityAliases?.has(destination[1]));
      }
      return message;
    }
    if (pids.has(destination)) {
      if (pidNodeId(destination[1]) === this.#nodeId) {
        if (this.#pidsById.get(destination[1])?.deref() === destination) return message;
      } else if (this.#distribution?.ready) {
        this.#distribution.sendMessage(fromPid, destination, message);
        return message;
      }
      throw new Error('sending to a non-local PID is unsupported');
    }
    const address = tuples.get(destination);
    if (address?.length === 2 && isAtom(address[0]) &&
        this.isType('is_binary', address[1])) {
      const [nodeBytes, nodeBits] = address[1][1];
      const nodeName = new TextDecoder('utf-8', {fatal: true})
        .decode(nodeBytes.subarray(0, nodeBits / 8));
      if (nodeName === 'server' && this.#distribution?.ready) {
        this.#distribution.sendRegisteredMessage(fromPid, address[0], message);
        return message;
      }
      throw new Error('sending to a registered name on this distribution node is unsupported');
    }
    if (address?.length === 2 && isAtom(address[0]) && isAtom(address[1])) {
      throw new Error('sending to a registered name on a node is unsupported');
    }
    this.raiseError(this.atom('badarg'));
  }

  startTimer(kind, delay, destination, message, absolute = false) {
    if (typeof delay !== 'bigint' || (!absolute && delay < 0n)) this.raiseError(this.atom('badarg'));
    if (!absolute && delay > 4294967295n) throw new Error('timer delays above 4294967295 ms are unsupported');
    if (!isTerm(destination) || !isTerm(message)) throw new TypeError('expected supported Erlang terms');
    if (!this.#localPids.has(destination) && !isAtom(destination)) this.raiseError(this.atom('badarg'));
    let deadline;
    if (absolute) {
      if (delay < -9007199254740991n || delay > 9007199254740991n) {
        throw new RangeError('absolute timer deadline exceeds supported clock precision');
      }
      const now = this.#clockNow();
      const milliseconds = Math.floor(now);
      if (!Number.isSafeInteger(milliseconds)) throw new RangeError('clock exceeds supported millisecond precision');
      if (delay - BigInt(milliseconds) > 4294967295n) {
        throw new RangeError('absolute timer deadline is more than 4294967295 ms ahead');
      }
      deadline = Number(delay);
    }
    const ref = this.makeRef();
    const process = this.#pidProcesses.get(destination);
    if (!process && !isAtom(destination)) return ref;
    const timer = {ref, process, destination, message, kind,
      deadline: absolute ? deadline : this.#clockNow() + Number(delay)};
    this.#timers.set(ref, timer);
    if (process) {
      process.bifTimers ??= new Set();
      process.bifTimers.add(timer);
    }
    try {
      this.#scheduleBifTimer(timer);
    } catch (error) {
      this.#forgetBifTimer(timer);
      throw error;
    }
    return ref;
  }

  startTimerWithOptions(kind, delay, destination, message, options) {
    const {abs} = this.#parseTimerOptions(options, {abs: false});
    return this.startTimer(kind, delay, destination, message, abs);
  }

  accessTimer(ref, cancel, info = true) {
    if (!references.has(ref)) this.raiseError(this.atom('badarg'));
    const timer = this.#timers.get(ref);
    const remaining = timer && info
      ? BigInt(Math.max(0, Math.ceil(timer.deadline - this.#clockNow())))
      : this.atom('false');
    if (timer && cancel) {
      this.#forgetBifTimer(timer);
      this.#clock.clearTimeout(timer.handle);
    }
    return info ? remaining : this.atom('ok');
  }

  accessTimerWithOptions(ref, options, cancel, pid) {
    const {async, info = true} = this.#parseTimerOptions(options,
      cancel ? {async: false, info: true} : {async: false});
    const result = this.accessTimer(ref, cancel, info);
    if (!async) return result;
    if (info) {
      const process = this.#pidProcesses.get(pid);
      if (!process || process.status !== 'running') throw new Error('timer access requires the running process');
      this.#deliverMessage(process, this.tuple([
        this.atom(cancel ? 'cancel_timer' : 'read_timer'), ref, result,
      ]));
    }
    return this.atom('ok');
  }

  #parseTimerOptions(options, defaults) {
    const result = {...defaults};
    while (isCons(options)) {
      const [option, tail] = consValue(options);
      const pair = tuples.get(option);
      if (!pair || pair.length !== 2 || !isAtom(pair[0]) ||
          !Object.hasOwn(result, Symbol.keyFor(pair[0])) ||
          (pair[1] !== this.atom('true') && pair[1] !== this.atom('false'))) {
        this.raiseError(this.atom('badarg'));
      }
      result[Symbol.keyFor(pair[0])] = pair[1] === this.atom('true');
      options = tail;
    }
    if (options !== nil) this.raiseError(this.atom('badarg'));
    return result;
  }

  #forgetBifTimer(timer) {
    this.#timers.delete(timer.ref);
    timer.process?.bifTimers.delete(timer);
  }

  #scheduleBifTimer(timer) {
    const delay = Math.min(2147483647, Math.max(0, Math.ceil(timer.deadline - this.#clockNow())));
    const handle = this.#clock.setTimeout(() => {
      if (this.#timers.get(timer.ref) !== timer) return;
      try {
        if (this.#clockNow() < timer.deadline) {
          this.#scheduleBifTimer(timer);
          return;
        }
        this.#forgetBifTimer(timer);
        const message = timer.kind === 'start_timer'
          ? this.tuple([this.atom('timeout'), timer.ref, timer.message]) : timer.message;
        const process = timer.process ?? this.#registered.get(timer.destination);
        if (process) this.#deliverMessage(process, message);
      } catch (error) {
        this.#forgetBifTimer(timer);
        throw error;
      }
    }, delay);
    if (handle === undefined || handle === null) throw new TypeError('clock.setTimeout must return a handle');
    timer.handle = handle;
  }

  sendMessage(handle, message) {
    const process = this.#getProcess(handle);
    if (!isTerm(message)) throw new TypeError('message must be a supported Erlang term');
    if (process.status === 'completed' || process.status === 'failed') {
      throw new Error('cannot send a message to a terminated process');
    }
    this.#deliverMessage(process, message);
  }

  // Priority messages (OTP 28) are queued after earlier priority messages but
  // ahead of ordinary ones; a receive in progress rescans from that point.
  #deliverMessage(process, message, priority = false) {
    if (priority) {
      const position = process.priorityCount ?? 0;
      process.mailbox.insertAt(position, message);
      process.priorityCount = position + 1;
      if (process.markers) for (const marker of process.markers) if (marker.index >= position) marker.index++;
      if (process.receiveSkip > position) process.receiveSkip++;
      if (position <= process.receiveIndex) process.receiveIndex = position;
    } else {
      process.mailbox.push(message);
    }
    if (process.status === 'waiting') {
      this.#waiting.delete(process);
      process.status = 'runnable';
      this.#enqueue(process);
    }
  }

  processMailbox(handle) {
    return this.#getProcess(handle).mailbox.toArray();
  }

  receiveMessage(pid) {
    const process = this.#receiveProcess(pid);
    process.receiveChecked = true;
    return process.mailbox.get(process.receiveIndex) ?? null;
  }

  advanceMessage(pid) {
    const process = this.#receiveProcess(pid);
    if (process.receiveIndex >= process.mailbox.length) throw new Error('no current mailbox message');
    process.receiveIndex++;
    // Priority messages are always scanned; ordinary ones only from the marker.
    if (process.receiveSkip > process.receiveIndex && process.receiveIndex >= (process.priorityCount ?? 0)) {
      process.receiveIndex = process.receiveSkip;
    }
  }

  removeMessage(pid) {
    const process = this.#receiveProcess(pid);
    if (process.receiveIndex >= process.mailbox.length) throw new Error('no current mailbox message');
    this.#spliceMessage(process, process.receiveIndex);
    this.#endReceive(process);
  }

  timeoutMessage(pid) {
    this.#endReceive(this.#receiveProcess(pid));
  }

  #endReceive(process) {
    process.receiveIndex = 0;
    process.receiveSkip = 0;
    process.receiveChecked = false;
    this.#clearReceiveTimer(process);
  }

  #spliceMessage(process, index) {
    process.mailbox.removeAt(index);
    if (index < process.receiveIndex) process.receiveIndex--;
    if (index < process.receiveSkip) process.receiveSkip--;
    if (index < (process.priorityCount ?? 0)) process.priorityCount--;
    if (process.markers) for (const marker of process.markers) if (marker.index > index) marker.index--;
  }

  // Receive markers (BEAM's recv_marker_* instructions) let a receive that
  // matches a freshly created reference skip messages queued before it.
  recvMarkerReserve(pid) {
    const process = this.#receiveProcess(pid);
    process.markers ??= [];
    if (process.markers.length >= 4) process.markers.shift();
    const id = process.nextMarker = (process.nextMarker ?? 0) + 1;
    process.markers.push({id, index: process.mailbox.length, reference: undefined});
    return BigInt(id);
  }

  #findMarker(process, test) {
    return process.markers?.find(test);
  }

  recvMarkerBind(pid, marker, reference) {
    const process = this.#receiveProcess(pid);
    if (typeof marker !== 'bigint' || !references.has(reference)) return;
    const found = this.#findMarker(process, entry => BigInt(entry.id) === marker);
    if (found) found.reference = reference;
  }

  recvMarkerClear(pid, reference) {
    const process = this.#receiveProcess(pid);
    if (!process.markers) return;
    const index = process.markers.findIndex(entry => entry.reference === reference);
    if (index >= 0) process.markers.splice(index, 1);
  }

  recvMarkerUse(pid, reference) {
    const process = this.#receiveProcess(pid);
    const found = this.#findMarker(process, entry => entry.reference === reference);
    if (!found || process.receiveIndex !== 0) return;
    process.receiveSkip = found.index;
    if ((process.priorityCount ?? 0) === 0) process.receiveIndex = found.index;
  }

  #receiveProcess(pid) {
    const process = this.#pidProcesses.get(pid);
    if (!process || process.status !== 'running') throw new Error('receive requires the running process');
    return process;
  }

  #getProcess(handle) {
    const process = this.#processes.get(handle);
    if (!process) throw new TypeError('expected a process from this runtime');
    return process;
  }

  #defaultFlags() {
    return {
      priority: this.atom('normal'), message_queue_data: this.atom('on_heap'),
      error_handler: this.atom('error_handler'), min_heap_size: 233n, min_bin_vheap_size: 46422n,
      save_calls: 0n, scheduler: 0n, sensitive: false, async_dist: false, fullsweep_after: 65535n,
    };
  }

  #newProcess(module, name, args) {
    if (!Array.isArray(args) || args.some(value => !isTerm(value))) {
      throw new TypeError('arguments must be supported Erlang terms');
    }
    this.#identityAllocated = true;
    const pid = Object.freeze([PID, makePidId(this.#nodeId, nextPidId++)]);
    this.#localPids.add(pid);
    this.#pidsById.set(pid[1], new WeakRef(pid));
    this.#livePids.add(pid);
    const process = {
      pid, module, name, args: args.slice(), external: true, fn: undefined, state: undefined,
      continuations: [], mailbox: new Mailbox(), dictionary: [], receiveIndex: 0, receiveChecked: false, status: 'runnable',
      trapExit: false, links: new Set(), monitors: new Map(), monitoredBy: new Map(),
      initialCall: [module, name, args.length], groupLeader: undefined,
      flags: this.#defaultFlags(),
    };
    this.#pidProcesses.set(pid, process);
    return process;
  }

  #spawnErlang(process, action) {
    let module, name, list;
    if (action.args) {
      [module, name, list] = action.args;
    } else {
      if (!funs.has(action.fun) || this.funArity(action.fun) !== 0) this.raiseError(this.atom('badarg'));
      [module, name, list] = [this.atom('erlang'), this.atom('apply'), this.cons(action.fun, this.cons(nil, nil))];
    }
    if (!isAtom(module) || !isAtom(name)) this.raiseError(this.atom('badarg'));
    const args = [];
    while (isCons(list)) {
      const [head, tail] = consValue(list);
      args.push(head);
      list = tail;
    }
    if (list !== nil) this.raiseError(this.atom('badarg'));
    const handle = this.spawnProcess(Symbol.keyFor(module), Symbol.keyFor(name), args);
    const child = this.#processes.get(handle);
    if (args.length > 255) child.startError = new Error(`unsupported function arity: ${args.length}`);
    handle.result.catch(error => {
      if (!(error instanceof ErlangError && error.erlangClass === 'exit')) this.#onProcessError(handle.pid, error);
    });
    child.groupLeader = process.groupLeader ?? this.#defaultGroupLeader();
    child.parent = process.pid;
    if (action.flags) child.flags = action.flags;
    if (action.link) {
      process.links.add(child.pid);
      child.links.add(process.pid);
    }
    if (action.monitor) {
      const reference = this.#monitorProcess(process, this.atom('process'), child.pid, action.monitorOptions ?? nil);
      return this.tuple([child.pid, reference]);
    }
    return child.pid;
  }

  #enqueue(process) {
    this.#ready.push(process);
    this.#schedule();
  }

  // Ready processes run back to back inside one macrotask; the event loop only
  // gets control back every SCHEDULER_SLICE_MS so timers and I/O still run.
  #schedule() {
    if (this.#tickPending || this.#inTick || this.#readyHead >= this.#ready.length) return;
    this.#tickPending = true;
    scheduleMacrotask(() => this.#tick());
  }

  #tick() {
    this.#tickPending = false;
    this.#inTick = true;
    const deadline = performance.now() + SCHEDULER_SLICE_MS;
    try {
      while (this.#readyHead < this.#ready.length) {
        this.#runScheduled();
        if (performance.now() >= deadline) break;
      }
    } finally {
      this.#inTick = false;
      this.#schedule();
    }
  }

  #runScheduled() {
    const process = this.#ready[this.#readyHead++];
    if (this.#readyHead === this.#ready.length) {
      this.#ready = [];
      this.#readyHead = 0;
    } else if (this.#readyHead >= 1024 && this.#readyHead * 2 >= this.#ready.length) {
      this.#ready = this.#ready.slice(this.#readyHead);
      this.#readyHead = 0;
    }
    // A process can be terminated by an exit signal while it waits in the run queue.
    if (process.status !== 'runnable') return;
    process.status = 'running';
    try {
      const result = this.#runProcess(process, this.#reductionLimit);
      if (result.done) {
        const cleanupError = this.#exitProcess(process, this.atom('normal'));
        if (cleanupError) process.reject(cleanupError);
        else process.resolve(result.value);
      } else if (result.loading) {
        process.status = 'loading';
      } else if (result.waiting) {
        process.status = 'waiting';
        this.#waiting.add(process);
      } else {
        process.status = 'runnable';
        this.#enqueue(process);
      }
    } catch (error) {
      const cleanupError = this.#exitProcess(process, this.#exitReason(error));
      process.reject(cleanupError
        ? new AggregateError([error, cleanupError], 'process and timer cleanup failed')
        : error);
    }
  }

  #exitReason(error) {
    if (error instanceof ProcessExit) return error.reason;
    if (!(error instanceof ErlangError)) return this.atom('undef');
    const stack = error.stack === nil || isCons(error.stack) ? error.stack : nil;
    switch (error.erlangClass) {
      case 'error': return this.tuple([error.reason, stack]);
      case 'throw': return this.tuple([this.tuple([this.atom('nocatch'), error.reason]), stack]);
      default: return error.reason;
    }
  }

  #errorInfoLocation(module) {
    const errors = errorInfoModules.get(module);
    if (errors === undefined) return nil;
    return this.cons(this.tuple([this.atom('error_info'),
      this.map([[this.atom('module'), this.atom(errors)]])]), nil);
  }

  #location(module, line, extra) {
    const entry = line ? this.#locations.get(module)?.[line - 1] : undefined;
    let location = extra === undefined ? nil : this.cons(extra, nil);
    // Like BEAM, line numbers that do not fit a 24-bit location are dropped.
    if (entry && entry[1] < 0xffffff) {
      location = this.cons(this.tuple([this.atom('file'), listFromArray(Array.from(entry[0], c => BigInt(c.codePointAt(0))))]),
        this.cons(this.tuple([this.atom('line'), BigInt(entry[1])]), location));
    }
    return location;
  }

  // Frames of the callers of the current function, innermost first.
  // The Erlang-level stack of a process; a process inspecting itself is shown at its BIF call site.
  #currentStack(process) {
    if (process.module === undefined) return nil;
    if (process.module === 'erlang' || process.fn?.native) return this.#callerStacktrace(process);
    return this.cons(this.tuple([this.atom(process.module), this.atom(process.name),
      BigInt(process.fn?.arity ?? process.args?.length ?? 0), this.#location(process.module, process.line)]),
    this.#callerStacktrace(process));
  }

  #callerStacktrace(process) {
    const frames = [];
    if (process.tailCaller && (process.module === 'erlang' || process.fn?.native)) {
      // A tail-called BIF raises on behalf of the function that called it.
      const {module, name, arity, line} = process.tailCaller;
      frames.push([module, name, arity, line]);
    }
    for (let i = process.continuations.length - 1; i >= 0; i--) {
      const {module, name, fn, line} = process.continuations[i];
      frames.push([module, name, fn?.arity, line]);
    }
    return this.#frames(frames);
  }

  #frames(frames, callerArgs, callerInfo) {
    let stack = nil;
    const valid = frames.filter(([module, name, arity]) =>
      typeof module === 'string' && typeof name === 'string' && Number.isInteger(arity));
    for (let i = valid.length - 1; i >= 0; i--) {
      const [module, name, arity, line, args] = valid[i];
      const first = i === 0;
      stack = this.cons(this.tuple([this.atom(module), this.atom(name),
        first && callerArgs !== undefined ? callerArgs : args === undefined ? BigInt(arity) : listFromArray(args),
        this.#location(module, line, first ? callerInfo : undefined)]), stack);
    }
    return stack;
  }

  #stacktrace(process, error) {
    const {callArguments, bifFrame} = error;
    const frames = [];
    const raising = process.module === 'erlang' && ['error', 'exit', 'throw', 'raise', 'nif_error'].includes(process.name);
    if (!raising) {
      if (bifFrame === undefined || process.module !== 'erlang' ||
          this.tupleElement(bifFrame, 2) !== this.atom(process.name)) {
        const native = process.module === 'erlang' || process.fn?.native;
        frames.push([process.module, process.name, process.fn?.arity ?? process.args?.length, process.line,
          callArguments ?? (native ? process.args : undefined)]);
      }
    }
    const nativeFrame = !raising && frames.length && (process.module === 'erlang' || process.fn?.native);
    let stack = this.#frames(frames, undefined, raising ? undefined : error.callerInfo);
    if (nativeFrame && bifFrame === undefined && process.module !== 'erlang') {
      // Natively implemented library functions carry their arguments and error_info, like BIFs.
      const [module, name, , , args] = frames[0];
      stack = this.cons(this.tuple([this.atom(module), this.atom(name), listFromArray(args),
        this.#errorInfoLocation(module)]), nil);
    } else if (nativeFrame && bifFrame === undefined && isCons(stack)) {
      const frame = this.listHead(stack);
      stack = this.cons(this.tuple([this.tupleElement(frame, 1), this.tupleElement(frame, 2),
        this.tupleElement(frame, 3), this.#errorInfoLocation('erlang')]), nil);
    }
    let callers = this.#callerStacktrace(process);
    if (raising && (error.callerArgs !== undefined || error.callerInfo !== undefined) && isCons(callers)) {
      const frame = this.listHead(callers);
      let location = this.tupleElement(frame, 4);
      if (error.callerInfo !== undefined) location = listFromArray([...(listToArrayLocal(location)), error.callerInfo]);
      callers = this.cons(this.tuple([this.tupleElement(frame, 1), this.tupleElement(frame, 2),
        error.callerArgs ?? this.tupleElement(frame, 3), location]), this.listTail(callers));
    }
    if (stack === nil) stack = callers;
    else {
      const items = [];
      for (let item = stack; isCons(item); item = this.listTail(item)) items.push(this.listHead(item));
      stack = callers;
      for (let i = items.length - 1; i >= 0; i--) stack = this.cons(items[i], stack);
    }
    if (bifFrame !== undefined) stack = this.cons(bifFrame, stack);
    return this.truncateStacktrace(stack);
  }

  // Like BEAM, stacktraces keep at most max(1, backtrace_depth) frames.
  truncateStacktrace(stack) {
    const items = [];
    for (let item = stack; isCons(item); item = this.listTail(item)) {
      if (items.length === Math.max(1, this.backtraceDepth)) return listFromArray(items);
      items.push(this.listHead(item));
    }
    return stack;
  }

  // Ends a process and propagates its exit reason to monitors and links; returns any cleanup error.
  #exitProcess(process, reason) {
    this.#waiting.delete(process);
    let cleanupError;
    try {
      this.#finishProcess(process, reason === this.atom('normal') ? 'completed' : 'failed');
    } catch (error) {
      cleanupError = error;
    }
    for (const [reference, targetPid] of process.monitors) {
      if (pidNodeId(targetPid[1]) === this.#nodeId) {
        this.#pidProcesses.get(targetPid)?.monitoredBy.delete(reference);
      } else {
        this.#distribution?.demonitor(process.pid, reference);
      }
    }
    process.monitors.clear();
    for (const [reference, monitorPid] of process.monitoredBy) {
      const watcher = this.#pidProcesses.get(monitorPid);
      if (!watcher) continue;
      watcher.monitors.delete(reference);
      const object = process.monitorNames?.get(reference) ?? process.pid;
      const tag = watcher.monitorTags?.get(reference) ?? this.atom('DOWN');
      watcher.monitorTags?.delete(reference);
      if (watcher.aliases?.get(reference[1]) !== 'explicit_unalias') this.#removeAlias(reference);
      const priority = watcher.priorityAliases?.delete(reference[1]) ?? false;
      this.#deliverMessage(watcher, this.tuple([tag, reference, this.atom('process'), object, reason]), priority);
    }
    process.monitoredBy.clear();
    process.monitorNames = undefined;
    if (process.distributionRegistered && this.#distribution?.ready) {
      this.#distribution.processDown(process.pid, reason);
      process.distributionRegistered = false;
    }
    const links = [...process.links];
    process.links.clear();
    for (const pid of links) {
      const target = this.#pidProcesses.get(pid);
      if (!target) continue;
      target.links.delete(process.pid);
      this.#deliverExit(target, process.pid, reason);
    }
    return cleanupError;
  }

  #processFlag(process, flag, value) {
    if (!isAtom(flag)) this.raiseError(this.atom('badarg'));
    const name = Symbol.keyFor(flag);
    const bool = () => {
      if (value !== this.atom('true') && value !== this.atom('false')) this.raiseError(this.atom('badarg'));
      return value === this.atom('true');
    };
    const flags = process.flags;
    switch (name) {
      case 'trap_exit': {
        const previous = this.atom(process.trapExit ? 'true' : 'false');
        process.trapExit = bool();
        return previous;
      }
      case 'sensitive':
      case 'async_dist': {
        const previous = this.atom(flags[name] ? 'true' : 'false');
        flags[name] = bool();
        return previous;
      }
      case 'error_handler':
        if (!isAtom(value)) this.raiseError(this.atom('badarg'));
        break;
      case 'priority':
        if (!['low', 'normal', 'high', 'max'].includes(isAtom(value) ? Symbol.keyFor(value) : '')) {
          this.raiseError(this.atom('badarg'));
        }
        break;
      case 'message_queue_data':
        if (value !== this.atom('on_heap') && value !== this.atom('off_heap')) this.raiseError(this.atom('badarg'));
        break;
      case 'min_heap_size':
      case 'min_bin_vheap_size':
        if (typeof value !== 'bigint' || value < 0n) this.raiseError(this.atom('badarg'));
        break;
      case 'save_calls':
        if (typeof value !== 'bigint' || value < 0n || value > 10000n) this.raiseError(this.atom('badarg'));
        break;
      case 'scheduler':
        if (typeof value !== 'bigint' || value < 0n || value > 1n) this.raiseError(this.atom('badarg'));
        break;
      case 'max_heap_size':
        value = this.#maxHeapSize(value, flags.max_heap_size);
        break;
      default:
        this.raiseError(this.atom('badarg'));
    }
    const previous = flags[name];
    flags[name] = value;
    return previous;
  }

  // max_heap_size accepts a size or a map of size/kill/error_logger/include_shared_binaries.
  #maxHeapSize(value, current) {
    const entries = new Map((current ? this.mapEntries(current) : [[this.atom('size'), 0n],
      [this.atom('kill'), this.atom('true')], [this.atom('error_logger'), this.atom('true')],
      [this.atom('include_shared_binaries'), this.atom('false')]]).map(([k, v]) => [k, v]));
    if (typeof value === 'bigint') {
      if (value < 0n) this.raiseError(this.atom('badarg'));
      entries.set(this.atom('size'), value);
    } else if (this.isType('is_map', value)) {
      for (const [key, item] of this.mapEntries(value)) {
        const name = isAtom(key) ? Symbol.keyFor(key) : '';
        if (name === 'size' ? typeof item !== 'bigint' || item < 0n :
            ['kill', 'error_logger', 'include_shared_binaries'].includes(name) ? !this.isType('is_boolean', item) : true) {
          this.raiseError(this.atom('badarg'));
        }
        entries.set(key, item);
      }
    } else {
      this.raiseError(this.atom('badarg'));
    }
    return this.map([...entries]);
  }

  #linkProcess(process, pid) {
    if (!this.#localPids.has(pid)) {
      if (!pids.has(pid) || pidNodeId(pid[1]) === this.#nodeId) this.raiseError(this.atom('badarg'));
      if (!this.#distribution?.ready || !process.scheduled || !process.distributionRegistered) {
        this.#deliverExit(process, pid, this.atom('noconnection'));
        return this.atom('true');
      }
      process.links.add(pid);
      if (!this.#distribution.link(process.pid, pid)) this.#deliverExit(process, pid, this.atom('noconnection'));
      return this.atom('true');
    }
    if (pid === process.pid) return this.atom('true');
    const target = this.#livePids.has(pid) ? this.#pidProcesses.get(pid) : undefined;
    if (!target) {
      if (!process.trapExit) this.raiseError(this.atom('noproc'));
      this.#deliverMessage(process, this.tuple([this.atom('EXIT'), pid, this.atom('noproc')]));
      return this.atom('true');
    }
    process.links.add(pid);
    target.links.add(process.pid);
    return this.atom('true');
  }

  #unlinkProcess(process, pid) {
    if (!this.#localPids.has(pid)) {
      if (!pids.has(pid)) this.raiseError(this.atom('badarg'));
      if (pidNodeId(pid[1]) !== this.#nodeId) this.#distribution?.unlink(process.pid, pid);
      process.links.delete(pid);
      return this.atom('true');
    }
    process.links.delete(pid);
    const target = this.#pidProcesses.get(pid);
    target?.links.delete(process.pid);
    return this.atom('true');
  }

  #properList(value) {
    const list = properList(value);
    if (list === null) this.raiseError(this.atom('badarg'));
    return list;
  }

  #addAlias(process, reference, mode) {
    (process.aliases ??= new Map()).set(reference[1], mode);
    this.#aliases.set(reference[1], process);
  }

  #removeAlias(reference) {
    const owner = this.#aliases.get(reference[1]);
    if (!owner) return false;
    owner.priorityAliases?.delete(reference[1]);
    this.#aliases.delete(reference[1]);
    owner.aliases?.delete(reference[1]);
    return true;
  }

  #spawnArgs(op, args) {
    // Normalises spawn/2,4, spawn_link/2,4, spawn_monitor/2,4 and spawn_opt/2-5
    // (node arguments name the local node) into a spawn action.
    const [name, arity] = op.split('/');
    let rest = args.slice();
    const options = name === 'spawn_opt' ? this.#properList(rest.pop()) : [];
    if ((name === 'spawn_opt' && (arity === '3' || arity === '5')) || (name !== 'spawn_opt' && (arity === '2' || arity === '4'))) {
      const node = rest.shift();
      if (!isAtom(node)) this.raiseError(this.atom('badarg'));
      if (node !== this.atom('nonode@nohost')) this.raiseError(this.atom('notsup'));
    }
    const action = rest.length === 1 ? {fun: rest[0]} : {args: rest};
    if (name === 'spawn_link') action.link = true;
    if (name === 'spawn_monitor') action.monitor = true;
    for (const option of options) {
      if (option === this.atom('link')) action.link = true;
      else if (option === this.atom('monitor')) action.monitor = true;
      else if (tuples.get(option)?.length === 2 && tuples.get(option)[0] === this.atom('monitor')) {
        action.monitor = true;
        action.monitorOptions = tuples.get(option)[1];
      } else if (tuples.get(option)?.length === 2 && isAtom(tuples.get(option)[0])) {
        const [key, value] = tuples.get(option);
        const name = Symbol.keyFor(key);
        action.flags ??= this.#defaultFlags();
        if (name === 'fullsweep_after') {
          if (typeof value !== 'bigint' || value < 0n) this.raiseError(this.atom('badarg'));
          action.flags.fullsweep_after = value;
        } else if (['priority', 'message_queue_data', 'min_heap_size', 'min_bin_vheap_size',
          'max_heap_size', 'async_dist'].includes(name)) {
          this.#processFlag({flags: action.flags}, key, value);
        } else if (!['scheduler', 'error_handler'].includes(name)) {
          this.raiseError(this.atom('badarg'));
        }
      } else if (!isAtom(option)) {
        this.raiseError(this.atom('badarg'));
      }
    }
    return action;
  }

  #processOperation(process, op, args) {
    const value = result => ({type: 'return', value: result});
    switch (op) {
      case 'alias/0':
      case 'alias/1': {
        let mode = 'explicit_unalias', priority = false;
        for (const option of op === 'alias/1' ? this.#properList(args[0]) : []) {
          if (option === this.atom('explicit_unalias') || option === this.atom('reply')) mode = Symbol.keyFor(option);
          else if (option === this.atom('priority')) priority = true;
          else this.raiseError(this.atom('badarg'));
        }
        const reference = this.makeRef();
        this.#addAlias(process, reference, mode === 'reply' ? 'reply_demonitor' : mode);
        if (priority) (process.priorityAliases ??= new Set()).add(reference[1]);
        return value(reference);
      }
      case 'unalias/1': {
        const [reference] = args;
        if (!references.has(reference)) this.raiseError(this.atom('badarg'));
        if (!process.aliases?.has(reference[1])) return value(this.atom('false'));
        return value(this.atom(this.#removeAlias(reference) ? 'true' : 'false'));
      }
      case 'monitor/3':
        return value(this.#monitorProcess(process, args[0], args[1], args[2]));
      case 'group_leader/0':
        return value(process.groupLeader ?? this.#defaultGroupLeader());
      case 'group_leader/2': {
        const [leader, pid] = args;
        if (!pids.has(leader) || !this.#localPids.has(pid)) this.raiseError(this.atom('badarg'));
        const target = this.#pidProcesses.get(pid);
        if (!target || !this.#livePids.has(pid)) this.raiseError(this.atom('badarg'));
        target.groupLeader = leader;
        return value(this.atom('true'));
      }
      case 'process_info/1': {
        if (!this.#localPids.has(args[0])) this.raiseError(this.atom('badarg'));
        const items = ['current_function', 'initial_call', 'status', 'message_queue_len', 'links', 'dictionary',
          'trap_exit', 'error_handler', 'priority', 'group_leader', 'total_heap_size', 'heap_size', 'stack_size',
          'reductions', 'garbage_collection', 'suspending'];
        const info = this.processInfo(args[0], listFromArray(items.map(item => this.atom(item))), process);
        if (info === this.atom('undefined')) return value(info);
        const name = this.#pidProcesses.get(args[0])?.registeredName;
        return value(name === undefined ? info : this.cons(this.tuple([this.atom('registered_name'), name]), info));
      }
      case 'processes/0': {
        const live = [];
        for (const [id, ref] of this.#pidsById) {
          const pid = ref.deref();
          if (!pid) this.#pidsById.delete(id);
          else if (this.#livePids.has(pid)) live.push(pid);
        }
        live.sort((a, b) => a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
        return value(listFromArray(live));
      }
      case 'send/3': {
        let priority = false;
        for (const option of this.#properList(args[2])) {
          if (option === this.atom('priority')) priority = true;
          else if (option !== this.atom('noconnect') && option !== this.atom('nosuspend')) {
            this.raiseError(this.atom('badarg'));
          }
        }
        this.sendPidMessage(args[0], args[1], priority, process.pid);
        return value(this.atom('ok'));
      }
      case 'hibernate/3': {
        const [module, name, list] = args;
        const callArgs = properList(list);
        if (!isAtom(module) || !isAtom(name) || callArgs === null) this.raiseError(this.atom('badarg'));
        process.continuations = [];
        process.exceptionHandlers = [];
        return {type: 'tail', module: Symbol.keyFor(module), name: Symbol.keyFor(name), args: callArgs};
      }
      case 'statistics/1':
        return value(this.#statistics(process, args[0]));
      case 'halt/0':
      case 'halt/1':
      case 'halt/2': {
        const status = op === 'halt/0' ? 0n : args[0];
        if (typeof status !== 'bigint' && status !== this.atom('abort') && !this.isType('is_list', status)) {
          this.raiseError(this.atom('badarg'));
        }
        this.#halted = true;
        this.#onHalt(typeof status === 'bigint' ? Number(status) : status === this.atom('abort') ? 'abort' : 1,
          status);
        this.#terminateProcess(process, this.atom('killed'));
        return value(this.atom('true'));
      }
      case 'process_display/2':
        return value(this.atom('true'));
      case 'suspend_process/1':
      case 'suspend_process/2':
      case 'resume_process/1':
        if (!this.#localPids.has(args[0])) this.raiseError(this.atom('badarg'));
        return value(this.atom('true'));
      case 'process_flag/3':
        return value(this.atom('false'));
      default:
        if (/^spawn/.test(op)) return value(this.#spawnErlang(process, this.#spawnArgs(op, args)));
        throw new Error(`unknown process operation ${op}`);
    }
  }

  #statistics(process, item) {
    const ms = BigInt(Math.floor(this.#clockNow()));
    const previous = name => {
      const last = (process.statistics ??= {})[name] ?? 0n;
      process.statistics[name] = ms;
      return last;
    };
    switch (isAtom(item) ? Symbol.keyFor(item) : undefined) {
      case 'runtime':
      case 'wall_clock':
        return this.tuple([ms, ms - previous(Symbol.keyFor(item))]);
      case 'reductions':
      case 'exact_reductions':
        return this.tuple([0n, 0n]);
      case 'run_queue':
      case 'total_run_queue_lengths':
      case 'total_run_queue_lengths_all':
      case 'total_active_tasks':
      case 'total_active_tasks_all':
      case 'context_switches':
        return Symbol.keyFor(item) === 'context_switches' ? this.tuple([0n, 0n]) : 0n;
      case 'run_queue_lengths':
      case 'run_queue_lengths_all':
      case 'active_tasks':
      case 'active_tasks_all':
        return this.cons(0n, nil);
      case 'garbage_collection':
        return this.tuple([0n, 0n, 0n]);
      case 'io':
        return this.tuple([this.tuple([this.atom('input'), 0n]), this.tuple([this.atom('output'), 0n])]);
      case 'scheduler_wall_time':
      case 'scheduler_wall_time_all':
      case 'microstate_accounting':
        return this.atom('undefined');
      default:
        return this.raiseError(this.atom('badarg'));
    }
  }

  #monitorProcess(process, kind, target, options = nil) {
    if (!isAtom(kind) || Symbol.keyFor(kind) !== 'process') this.raiseError(this.atom('badarg'));
    let aliasMode, tag, priority = false;
    for (const option of this.#properList(options)) {
      if (option === this.atom('priority')) {
        priority = true;
        continue;
      }
      const pair = tuples.get(option);
      if (pair?.length !== 2) this.raiseError(this.atom('badarg'));
      if (pair[0] === this.atom('alias') &&
          ['explicit_unalias', 'demonitor', 'reply_demonitor'].includes(Symbol.keyFor(pair[1]))) {
        aliasMode = Symbol.keyFor(pair[1]);
      } else if (pair[0] === this.atom('tag')) {
        tag = pair[1];
      } else {
        this.raiseError(this.atom('badarg'));
      }
    }
    let targetProcess, object = target;
    if (isAtom(target)) {
      targetProcess = this.#registered.get(target);
      object = this.tuple([target, this.atom('nonode@nohost')]);
    } else if (this.#localPids.has(target)) {
      targetProcess = this.#pidProcesses.get(target);
    } else if (pids.has(target) && pidNodeId(target[1]) !== this.#nodeId) {
      const reference = this.makeRef();
      if (aliasMode) this.#addAlias(process, reference, aliasMode);
      if (priority) (process.priorityAliases ??= new Set()).add(reference[1]);
      if (!this.#distribution?.ready || !process.scheduled || !process.distributionRegistered) {
        if (aliasMode === 'demonitor' || aliasMode === 'reply_demonitor') this.#removeAlias(reference);
        this.#deliverMessage(process, this.tuple([
          tag ?? this.atom('DOWN'), reference, this.atom('process'), target, this.atom('noconnection'),
        ]), priority);
        return reference;
      }
      if (tag !== undefined) (process.monitorTags ??= new Map()).set(reference, tag);
      process.monitors.set(reference, target);
      if (!this.#distribution.monitor(process.pid, target, reference)) {
        process.monitors.delete(reference);
        process.monitorTags?.delete(reference);
        this.#deliverMessage(process, this.tuple([
          tag ?? this.atom('DOWN'), reference, this.atom('process'), target, this.atom('noconnection'),
        ]), priority);
      }
      return reference;
    } else {
      this.raiseError(this.atom('badarg'));
    }
    const reference = this.makeRef();
    if (aliasMode) this.#addAlias(process, reference, aliasMode);
    if (priority) (process.priorityAliases ??= new Set()).add(reference[1]);
    if (!targetProcess || !this.#livePids.has(targetProcess.pid)) {
      if (aliasMode === 'demonitor' || aliasMode === 'reply_demonitor') this.#removeAlias(reference);
      this.#deliverMessage(process, this.tuple([
        tag ?? this.atom('DOWN'), reference, this.atom('process'), object, this.atom('noproc'),
      ]), priority);
      return reference;
    }
    if (tag !== undefined) (process.monitorTags ??= new Map()).set(reference, tag);
    process.monitors.set(reference, targetProcess.pid);
    targetProcess.monitoredBy.set(reference, process.pid);
    if (isAtom(target)) (targetProcess.monitorNames ??= new Map()).set(reference, object);
    return reference;
  }

  #demonitorProcess(process, reference, options = nil) {
    let flush = false, info = false;
    while (isCons(options)) {
      const [option, tail] = consValue(options);
      if (option === this.atom('flush')) flush = true;
      else if (option === this.atom('info')) info = true;
      else this.raiseError(this.atom('badarg'));
      options = tail;
    }
    if (options !== nil || !references.has(reference)) this.raiseError(this.atom('badarg'));
    const targetPid = process.monitors.get(reference);
    const tag = process.monitorTags?.get(reference) ?? this.atom('DOWN');
    process.monitorTags?.delete(reference);
    if (!process.aliases?.has(reference[1])) process.priorityAliases?.delete(reference[1]);
    if (process.aliases?.has(reference[1]) && process.aliases.get(reference[1]) !== 'explicit_unalias') {
      this.#removeAlias(reference);
    }
    if (targetPid !== undefined) {
      process.monitors.delete(reference);
      if (pidNodeId(targetPid[1]) === this.#nodeId) {
        const target = this.#pidProcesses.get(targetPid);
        target?.monitoredBy.delete(reference);
        target?.monitorNames?.delete(reference);
      } else {
        this.#distribution?.demonitor(process.pid, reference);
      }
    }
    // An active monitor cannot have queued its DOWN message yet.
    if (flush && targetPid === undefined) {
      const down = tag;
      for (let i = process.mailbox.length - 1; i >= 0; i--) {
        const message = process.mailbox.get(i);
        if (this.isType('is_tuple', message) && this.tupleSize(message) === 5 &&
            this.tupleElement(message, 1) === down && this.tupleElement(message, 2) === reference) {
          this.#spliceMessage(process, i);
        }
      }
    }
    return this.atom(!info || targetPid !== undefined ? 'true' : 'false');
  }

  #exitSignal(process, pid, reason) {
    if (!this.#localPids.has(pid)) {
      if (!pids.has(pid)) this.raiseError(this.atom('badarg'));
      if (pidNodeId(pid[1]) !== this.#nodeId && this.#distribution?.ready) {
        this.#distribution.exitSignal(process.pid, pid, reason);
      }
      return this.atom('true');
    }
    const target = this.#pidProcesses.get(pid);
    if (!target || !this.#livePids.has(pid)) return this.atom('true');
    if (reason === this.atom('kill')) this.#terminateProcess(target, this.atom('killed'));
    else if (target === process && reason === this.atom('normal') && !process.trapExit) this.#terminateProcess(process, reason);
    else this.#deliverExit(target, process.pid, reason);
    return this.atom('true');
  }

  #deliverExit(process, fromPid, reason) {
    if (!this.#livePids.has(process.pid)) return;
    if (process.trapExit) {
      this.#deliverMessage(process, this.tuple([this.atom('EXIT'), fromPid, reason]));
    } else if (reason !== this.atom('normal')) {
      this.#terminateProcess(process, reason);
    }
  }

  #terminateProcess(process, reason) {
    if (!this.#livePids.has(process.pid)) return;
    if (process.status === 'running') {
      // The running process notices this after its current action; see #runProcess.
      process.pendingExit ??= reason;
      return;
    }
    const failure = new ProcessExit(reason);
    const cleanupError = this.#exitProcess(process, reason);
    process.reject?.(cleanupError ? new AggregateError([failure, cleanupError], 'process cleanup failed') : failure);
  }

  #finishProcess(process, status) {
    process.status = status;
    const errors = [];
    if (process.cleanups) {
      const cleanups = [...process.cleanups];
      process.cleanups.clear();
      for (const cleanup of cleanups) {
        try {
          cleanup();
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (process.registeredName !== undefined) {
      this.#registered.delete(process.registeredName);
      process.registeredName = undefined;
    }
    try {
      this.#clearReceiveTimer(process);
    } catch (error) {
      errors.push(error);
    }
    if (process.bifTimers) {
      for (const timer of process.bifTimers) {
        this.#forgetBifTimer(timer);
        try {
          this.#clock.clearTimeout(timer.handle);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (process.aliases) {
      for (const id of process.aliases.keys()) this.#aliases.delete(id);
      process.aliases = undefined;
    }
    this.#livePids.delete(process.pid);
    this.#pidProcesses.delete(process.pid);
    process.fn = undefined;
    process.state = undefined;
    process.args = [];
    process.continuations = [];
    process.dictionary = [];
    process.cleanups = undefined;
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'failed to clear process timers');
  }

  #clearReceiveTimer(process) {
    const timer = process.receiveTimer;
    process.receiveTimer = undefined;
    if (timer?.handle !== undefined) this.#clock.clearTimeout(timer.handle);
  }

  #clockNow() {
    const now = this.#clock.now();
    if (typeof now !== 'number' || !Number.isFinite(now)) throw new TypeError('clock.now must return a finite number');
    return now;
  }

  monotonicTime(unit) {
    let units;
    if (typeof unit === 'bigint' && unit > 0n) units = unit;
    else if (isAtom(unit)) {
      switch (Symbol.keyFor(unit)) {
        case 'second':
        case 'seconds': units = 1n; break;
        case 'millisecond':
        case 'milli_seconds': units = 1000n; break;
        case 'microsecond':
        case 'micro_seconds': units = 1000000n; break;
        case 'nanosecond':
        case 'nano_seconds':
        case 'native':
        case 'perf_counter': units = 1000000000n; break;
        default: this.raiseError(this.atom('badarg'));
      }
    } else this.raiseError(this.atom('badarg'));
    const now = this.#clockNow();
    const milliseconds = Math.floor(now);
    if (!Number.isSafeInteger(milliseconds)) throw new RangeError('clock exceeds supported millisecond precision');
    const whole = Math.trunc(now);
    const nanoseconds = BigInt(whole) * 1000000n + BigInt(Math.floor((now - whole) * 1000000));
    const scaled = nanoseconds * units;
    return scaled >= 0n ? scaled / 1000000000n : -((-scaled + 999999999n) / 1000000000n);
  }

  #scheduleReceiveTimer(process, timer) {
    const delay = Math.min(2147483647, Math.max(0, Math.ceil(timer.deadline - this.#clockNow())));
    const handle = this.#clock.setTimeout(() => {
      if (process.receiveTimer !== timer) return;
      timer.handle = undefined;
      try {
        if (this.#clockNow() < timer.deadline) {
          this.#scheduleReceiveTimer(process, timer);
          return;
        }
        timer.expired = true;
        if (process.status === 'waiting') process.state = {...process.state, pc: timer.timeoutPc};
      } catch (error) {
        process.startError = error;
      }
      if (process.status === 'waiting') {
        this.#waiting.delete(process);
        process.status = 'runnable';
        this.#enqueue(process);
      }
    }, delay);
    if (handle === undefined || handle === null) throw new TypeError('clock.setTimeout must return a handle');
    timer.handle = handle;
  }

  #prepareWait(process) {
    const pending = process.receiveChecked && process.receiveIndex < process.mailbox.length;
    process.receiveChecked = false;
    if (!pending) process.receiveIndex = process.mailbox.length;
    return pending;
  }

  // Reductions used by a process, including the slice it is running now.
  #reductions(process) {
    const active = activeSlice;
    let total = process.reductions ?? 0;
    if (active?.process === process && Number.isFinite(active.limit)) total += active.limit - active.budget.remaining;
    return BigInt(total);
  }

  // Charges extra reductions (large binary copies, bump_reductions) to the running process.
  chargeReductions(count) {
    chargeProcessReductions(count);
  }

  chargeBigArithmetic(op, left, right) {
    if (!isSmallInteger(left) || (typeof right === 'bigint' && !isSmallInteger(right))) {
      chargeBigArithmetic(op, left, right);
    }
  }

  // Integer band/bor/bxor/div/rem on operands outside the small range, as
  // inlined by compiled code; charges reductions by operand size.
  bigIntegerOp(op, left, right) {
    chargeBigArithmetic(op, left, right);
    switch (op) {
      case 'band': return left & right;
      case 'bor': return left | right;
      case 'bxor': return left ^ right;
      case 'div': return left / right;
      case 'rem': return left % right;
      case 'bnot': return checkInteger(~left);
    }
    throw new Error(`invalid integer operation: ${op}`);
  }

  #runProcess(process, limit) {
    const budget = {remaining: limit};
    const outer = activeSlice;
    activeSlice = {process, budget, limit};
    try {
      return this.#runProcessSlice(process, budget);
    } finally {
      if (Number.isFinite(limit)) process.reductions = (process.reductions ?? 0) + limit - Math.max(budget.remaining, 0);
      activeSlice = outer;
    }
  }

  #runProcessSlice(process, budget) {
    while (true) {
      try {
        return this.#runFrames(process, budget);
      } catch (caught) {
        let error = caught;
        // Engines cap BigInt size (SpiderMonkey: 2^20 bits); report it like BEAM's integer limit.
        if (error instanceof RangeError && /bigint/i.test(error.message)) {
          error = new ErlangError(this.atom('system_limit'), 'error');
        }
        if (!(error instanceof ErlangError) || error instanceof ProcessExit) throw error;
        process.line = budget.line;
        if (error.stack === nil) error.stack = this.#stacktrace(process, error);
        const handler = process.exceptionHandlers?.pop();
        if (!handler) throw error;
        if (process.continuations.length > handler.depth) {
          const frame = process.continuations[handler.depth];
          process.fn = frame.fn;
          process.module = frame.module;
          process.name = frame.name;
          process.external = frame.external;
          process.continuations.length = handler.depth;
        }
        process.state = {pc: handler.pc, y: handler.y};
        process.args = [];
        process.resumedAction = undefined;
        process.pendingException = [this.atom(error.erlangClass), error.reason, error.stack];
      }
    }
  }

  // Function lookup by name/arity, cached per module function table.
  #lookupFunction(module, name, arity) {
    if (module === 'erlang' && name === 'module_info' && (arity === 0 || arity === 1)) {
      return {
        name, arity, exported: true,
        run: (rt, args) => ({type: 'return', value: rt.#moduleInfo('erlang', arity, args)}),
      };
    }
    const table = this.modules.get(module);
    if (table === undefined) return undefined;
    let cache = this.#functionCache.get(module);
    if (cache === undefined || cache.table !== table) {
      cache = {table, functions: new Map()};
      this.#functionCache.set(module, cache);
    }
    let byArity = cache.functions.get(name);
    if (byArity === undefined) cache.functions.set(name, byArity = []);
    let fn = byArity[arity];
    if (fn === undefined) fn = byArity[arity] = table.get(JSON.stringify([name, arity])) ?? null;
    return fn ?? undefined;
  }

  #runFrames(process, budget) {
    if ('startError' in process) {
      const error = process.startError;
      delete process.startError;
      throw error;
    }
    while (budget.remaining > 0) {
      if (!process.fn) {
        if (!Array.isArray(process.args) || process.args.some(value => !isTerm(value) && value?.[0] !== MATCH_CONTEXT)) {
          throw new TypeError('arguments must be supported Erlang terms');
        }
        const {external, module, name, args} = process;
        process.fn = external && module === 'erlang' ? callableBif(name, args.length) : undefined;
        // Native overrides run without waiting for their compiled module.
        if (!process.fn && !this.modules.has(module)) process.fn = nativeModuleFunction(module, name, args.length);
        if (!process.fn && module !== 'erlang' && process.initializingModule !== module &&
            (!this.modules.has(module) || this.#moduleLoads.has(module) || this.#onLoads.has(module))) {
          const diagnostic = `undefined or unsupported function: ${module}:${name}/${args.length}`;
          if (!process.scheduled) throw new Error(`${diagnostic}; use invokeAsync or loadModule to load code`);
          return this.#suspendForLoad(process, this.#loadDependency(process, module).catch(error => {
            throw this.#undefError(process, `${diagnostic}; ${error.message}`, error);
          }), false);
        }
        if (!process.fn) process.fn = this.#lookupFunction(module, name, args.length);
        if (!process.fn || (external && !process.fn.exported)) {
          throw this.#undefError(process, `undefined or unsupported function: ${module}:${name}/${args.length}`);
        }
      }
      const previous = budget.remaining;
      budget.line = process.line;
      // Older ABI 26 modules account for instructions themselves.
      if (process.fn.callReductions && process.state === undefined && process.resumedAction === undefined) {
        budget.remaining--;
      }
      let action = process.resumedAction ?? process.fn.run(this, process.args.slice(), process.state, budget, process.pid);
      process.line = budget.line;
      process.resumedAction = undefined;
      if (action.type === 'load_nif') action = {...action, name: this.#nifName(action.name)};
      if (!process.fn.callReductions && budget.remaining === previous) budget.remaining--;
      if (action.type === 'load_nif') {
        if (!process.scheduled) throw new Error('synchronous invocation cannot load a NIF; use invokeAsync');
        return this.#suspendForLoad(process,
          this.#loadNif(process.callingModule, action.name, action.info), true);
      } else if (action.type === 'load') {
        const pending = action.modules.filter(name => name !== 'erlang' && name !== process.initializingModule &&
          (!this.modules.has(name) || this.#moduleLoads.has(name) || this.#onLoads.has(name)));
        if (pending.length) {
          if (!process.scheduled) throw new Error('synchronous invocation cannot load code; use invokeAsync or loadModule');
          return this.#suspendForLoad(process, Promise.all(pending.map(name =>
            this.#loadDependency(process, name).then(() => null, () => name)))
            .then(failed => action.done(this, failed.filter(name => name !== null))), true);
        }
        action = {type: 'return', value: action.done(this, [])};
      } else if (action.type === 'async') {
        if (!process.scheduled) throw new Error('asynchronous IO requires invokeAsync');
        return this.#suspendForLoad(process, action.run(), true);
      } else if (action.type === 'dictionary') {
        action = {type: 'return', value: this.#processDictionary(process, action.name, action.args)};
      } else if (action.type === 'spawn') {
        action = {type: 'return', value: this.#spawnErlang(process, action)};
      } else if (action.type === 'exit_signal') {
        action = {type: 'return', value: this.#exitSignal(process, action.pid, action.reason)};
      } else if (action.type === 'fun_call' || action.type === 'tail_fun') {
        if (!funs.has(action.fun)) this.raiseError(this.tuple([this.atom('badfun'), action.fun]));
        const data = this.funValue(action.fun);
        const callArgs = this.funCallArgs(action.fun, action.args);
        if (action.type === 'fun_call') process.continuations.push({
          fn: process.fn, state: action.state, module: process.module, name: process.name, external: process.external,
          line: process.line,
        });
        process.tailCaller = action.type === 'tail_fun'
          ? {module: process.module, name: process.name, arity: process.fn?.arity, line: process.line} : undefined;
        process.line = 0;
        if (process.module !== 'erlang') process.callingModule = process.module;
        process.module = data.module;
        process.name = data.name;
        process.args = callArgs;
        process.external = Boolean(data.external);
        process.fn = undefined;
        process.state = undefined;
        continue;
      } else if (action.type === 'process_op') {
        action = this.#processOperation(process, action.op, action.args);
        if (action.type === 'tail') {
          if (process.module !== 'erlang') process.callingModule = process.module;
          process.module = action.module;
          process.name = action.name;
          process.args = action.args;
          process.external = true;
          process.tailCaller = undefined;
          process.fn = undefined;
          process.state = undefined;
          continue;
        }
      } else if (action.type === 'process_flag') {
        action = {type: 'return', value: this.#processFlag(process, action.flag, action.value)};
      } else if (action.type === 'link') {
        action = {type: 'return', value: this.#linkProcess(process, action.pid)};
      } else if (action.type === 'unlink') {
        action = {type: 'return', value: this.#unlinkProcess(process, action.pid)};
      } else if (action.type === 'monitor') {
        action = {type: 'return', value: this.#monitorProcess(process, action.kind, action.target)};
      } else if (action.type === 'demonitor') {
        action = {type: 'return', value: this.#demonitorProcess(process, action.reference, action.options)};
      } else if (action.type === 'module_info') {
        action = {
          type: 'return',
          value: this.#moduleInfo(action.module, action.arity, action.args),
        };
      }
      if (process.pendingExit !== undefined) throw new ProcessExit(process.pendingExit);
      if (action.type === 'return') {
        if (!isTerm(action.value)) throw new TypeError('return value must be a supported Erlang term');
        if (process.continuations.length === 0) return {done: true, value: action.value};
        Object.assign(process, process.continuations.pop());
        process.args = [action.value];
      } else if (action.type === 'call' || action.type === 'tail') {
        if (action.type === 'call') process.continuations.push({
          fn: process.fn, state: action.state, module: process.module, name: process.name, external: process.external,
          line: process.line,
        });
        process.tailCaller = action.type === 'tail'
          ? {module: process.module, name: process.name, arity: process.fn?.arity, line: process.line} : undefined;
        process.line = 0;
        if (process.module !== 'erlang') process.callingModule = process.module;
        ({module: process.module, name: process.name, args: process.args, external: process.external} = action);
        process.fn = undefined;
        process.state = undefined;
      } else if (action.type === 'yield') {
        process.state = action.state;
        process.args = action.registers;
        return {done: false};
      } else if (action.type === 'wait') {
        process.state = action.state;
        process.args = action.registers;
        // A message can arrive between an exhausted scan and wait across a yield.
        if (this.#prepareWait(process)) continue;
        return {done: false, waiting: true};
      } else if (action.type === 'wait_timeout') {
        let timer = process.receiveTimer;
        if (!timer) {
          const value = action.timeout;
          if (value !== this.atom('infinity') &&
              (typeof value !== 'bigint' || value < 0n || value > 4294967295n)) {
            // The failed receive ends; the next one scans the whole mailbox.
            this.#endReceive(process);
            this.raiseError(this.atom('timeout_value'));
          }
          if (value === 0n) {
            process.state = {...action.state, pc: action.timeoutPc};
            process.args = action.registers;
            continue;
          }
          timer = {timeoutPc: action.timeoutPc, expired: false};
          process.receiveTimer = timer;
          if (value !== this.atom('infinity')) {
            timer.deadline = this.#clockNow() + Number(value);
            this.#scheduleReceiveTimer(process, timer);
          }
        }
        process.args = action.registers;
        if (timer.expired) {
          process.state = {...action.state, pc: action.timeoutPc};
          continue;
        }
        process.state = action.state;
        if (this.#prepareWait(process)) continue;
        return {done: false, waiting: true};
      } else {
        throw new Error(`unsupported runtime action: ${action.type}`);
      }
    }
    return {done: false};
  }
}

const errorInfoModules = new Map([
  ...['erlang', 'erts_internal', 'atomics', 'counters', 'persistent_term'].map(module => [module, 'erl_erts_errors']),
  ...['lists', 'maps', 'binary', 'ets', 'unicode', 'math', 'string', 're'].map(module => [module, 'erl_stdlib_errors']),
  ...['os', 'code'].map(module => [module, 'erl_kernel_errors']),
]);

function listToArrayLocal(list) {
  const items = [];
  for (let item = list; isCons(item); item = item[1][1]) items.push(item[1][0]);
  return items;
}

function moduleBifEntry(name, arity, run) {
  return {
    name, arity, exported: true, native: true,
    run: (rt, args, state, budget, pid) => {
      const result = run(rt, args, pid);
      return isModuleBifAction(result) ? result : {type: 'return', value: result};
    },
  };
}

const nativeEntries = new Map();
function nativeModuleFunction(module, name, arity) {
  if (!nativeEntries.has(module)) {
    const entries = new Map();
    for (const [bifName, bifArity, run] of moduleBifs.get(module) ?? []) {
      entries.set(`${bifName}/${bifArity}`, moduleBifEntry(bifName, bifArity, run));
    }
    nativeEntries.set(module, entries);
  }
  return nativeEntries.get(module).get(`${name}/${arity}`);
}

function defaultStdout() {
  if (globalThis.process?.stdout?.write) return text => globalThis.process.stdout.write(text);
  let pending = '';
  return text => {
    const lines = (pending + text).split('\n');
    pending = lines.pop();
    for (const line of lines) console.log(line);
  };
}

function isModuleBifAction(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && typeof value.type === 'string';
}

moduleBifs.set('ets', etsBifs());
for (const [module, definitions] of [...stdlibBifs(), ...ertsBifs(), ...kernelBifs(), ...reBifs(), ...fileBifs(), ...ttyBifs()]) {
  moduleBifs.set(module, [...(moduleBifs.get(module) ?? []), ...definitions]);
}
for (const [name, arity, fn] of erlangBifs()) {
  callableBifs.set(JSON.stringify([name, arity]), {
    exported: true,
    run: (rt, args, state, budget, pid) => {
      const result = fn(rt, args, pid);
      return isModuleBifAction(result) ? result : {type: 'return', value: result};
    },
  });
}
for (const name of ['true', 'false', 'undefined', 'ok', 'error', 'badarg', 'badarith', 'badmatch', 'function_clause',
  'case_clause', 'if_clause', 'undef', 'badfun', 'badarity', 'noproc', 'normal', 'kill', 'killed', 'nil', 'infinity',
  'EXIT', 'DOWN', 'process', 'utf8', 'latin1', 'unicode', 'erlang', 'nonode@nohost', 'timeout_value', 'system_limit',
  'throw', 'exit', 'badkey', 'badmap', 'badrecord', 'try_clause', 'noconnection', 'nocatch', 'none', 'all',
  'module', 'name', 'arity', 'env', 'type', 'local', 'external', 'safe', 'used', 'trap_exit', 'self', 'node']) {
  existingAtoms.add(name);
}

export function isErlangBif(name, arity) {
  return callableBifs.has(JSON.stringify([name, arity]));
}
