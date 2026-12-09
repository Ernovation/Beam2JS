import {
  DEFAULT_DISTRIBUTION_TERM_DEPTH,
  MAX_DISTRIBUTION_TERM_DEPTH,
  decodeDistributedTerm,
  encodeDistributedTerm,
  encodeTerm,
} from './otp/etf.mjs';
import {pidNodeId, pidSerial} from './otp/term.mjs';

const VERSION = 1;
const MAX_TERM_BYTES = 760 * 1024;
const MAX_APPLICATION_MESSAGE_BYTES = 64 * 1024;
const MAX_U64 = (1n << 64n) - 1n;

function nodeText(nodeId) {
  return BigInt(nodeId).toString(16).padStart(32, '0');
}

function pidAddress(pid) {
  const identity = BigInt(pid[1]);
  return {node: nodeText(pidNodeId(identity)), id: pidSerial(identity).toString()};
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_TERM_BYTES * 4 / 3) + 4) {
    throw new TypeError('invalid distributed term payload');
  }
  const binary = atob(value);
  if (binary.length > MAX_TERM_BYTES) throw new RangeError('distributed term exceeds size limit');
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

export function encodeDistributedPidToken(runtime, pid) {
  if (!runtime.isType('is_pid', pid)) throw new TypeError('expected a PID');
  const bytes = encodeDistributedTerm(runtime, pid);
  if (bytes === null) throw new TypeError('PID cannot be encoded for distribution');
  return bytesToBase64(bytes);
}

export function decodeDistributedPidToken(runtime, token) {
  const bytes = base64ToBytes(token);
  const result = decodeDistributedTerm(runtime, bytes, {
    safe: true,
    existingAtom: () => false,
  });
  if (result.used !== bytes.length || !runtime.isType('is_pid', result.term)) {
    throw new TypeError('invalid distributed PID token');
  }
  return result.term;
}

function parsePidAddress(runtime, value) {
  if (!value || typeof value.node !== 'string' || !/^[0-9a-f]{32}$/.test(value.node) ||
      typeof value.id !== 'string' || !/^(0|[1-9]\d*)$/.test(value.id)) {
    throw new TypeError('invalid distributed PID');
  }
  const nodeId = BigInt(`0x${value.node}`);
  const serial = BigInt(value.id);
  if (serial > MAX_U64) throw new RangeError('distributed PID exceeds identifier limit');
  return runtime.lookupPidNode(nodeId, serial);
}

function parseReferenceAddress(runtime, value) {
  if (!value || typeof value.node !== 'string' || !/^[0-9a-f]{32}$/.test(value.node) ||
      typeof value.id !== 'string' || !/^(0|[1-9]\d*)$/.test(value.id)) {
    throw new TypeError('invalid distributed reference');
  }
  const nodeId = BigInt(`0x${value.node}`);
  const serial = BigInt(value.id);
  if (serial > MAX_U64) throw new RangeError('distributed reference exceeds identifier limit');
  return runtime.lookupRefNode(nodeId, serial);
}

export class DistributionConnection {
  #runtime;
  #socket;
  #onError;
  #openPromise;
  #resolveOpen;
  #rejectOpen;
  #challengeReceived = false;
  #maxTermDepth = DEFAULT_DISTRIBUTION_TERM_DEPTH;
  #ready = false;
  #closed = false;
  #registered = new Set();
  #registrationWaiters = new Map();

  constructor(runtime, url, onError) {
    this.#runtime = runtime;
    this.#onError = onError;
    const parsed = new URL(url, globalThis.document?.baseURI);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      throw new TypeError('distribution URL must use ws: or wss:');
    }
    if (typeof globalThis.WebSocket !== 'function') {
      throw new Error('WebSocket is not available in this environment');
    }
    this.#socket = new globalThis.WebSocket(parsed);
    this.#socket.addEventListener('message', event => this.#receive(event.data));
    this.#socket.addEventListener('error', () => {
      this.#fail(new Error('distribution WebSocket failed'));
    });
    this.#socket.addEventListener('close', event => {
      this.#closed = true;
      const error = new Error(`distribution WebSocket closed (${event.code})`);
      error.code = event.code;
      this.#rejectRegistrationWaiters(error);
      if (!this.#challengeReceived) this.#fail(error);
      else this.#runtime.distributionClosed();
    });
  }

  get ready() {
    return this.#ready && !this.#closed;
  }

  connect() {
    if (this.#openPromise) throw new Error('distribution connection already started');
    this.#openPromise = new Promise((resolve, reject) => {
      this.#resolveOpen = resolve;
      this.#rejectOpen = reject;
    });
    if (this.#closed) this.#rejectOpen(new Error('distribution WebSocket closed before challenge'));
    else if (this.#challengeReceived) this.#resolveOpen();
    return this.#openPromise;
  }

  sendApplication(from, encodedTerm) {
    if (!this.#challengeReceived || this.#closed) {
      throw new Error('distribution transport has not received its challenge');
    }
    if (this.#ready) {
      throw new Error('application messages are only available before distribution admission');
    }
    if (!(encodedTerm instanceof Uint8Array) || encodedTerm.length > MAX_APPLICATION_MESSAGE_BYTES) {
      throw new TypeError('invalid or oversized application message');
    }
    this.#socket.send(JSON.stringify({
      type: 'application_message',
      version: VERSION,
      node: nodeText(this.#runtime.nodeId),
      from: pidAddress(from),
      term: bytesToBase64(encodedTerm),
    }));
  }

  close() {
    this.#socket.close(1000, 'runtime disconnected');
  }

  registerProcess(pid) {
    return this.#send({type: 'register', pid: pidAddress(pid)});
  }

  waitForRegistration(pid) {
    if (!this.ready) return Promise.reject(new Error('distribution is not connected'));
    const address = pidAddress(pid);
    const key = `${address.node}:${address.id}`;
    if (this.#registered.has(key)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const waiters = this.#registrationWaiters.get(key) ?? [];
      waiters.push({resolve, reject});
      this.#registrationWaiters.set(key, waiters);
    });
  }

  processDown(pid, reason) {
    const term = encodeDistributedTerm(this.#runtime, reason);
    if (term === null) throw new TypeError('process exit reason cannot be encoded');
    return this.#send({type: 'process_down', pid: pidAddress(pid), reason: bytesToBase64(term)});
  }

  sendMessage(from, to, message) {
    const term = encodeDistributedTerm(this.#runtime, message);
    if (term === null) throw new TypeError('message cannot be encoded for distribution');
    return this.#send({
      type: 'send',
      from: from ? pidAddress(from) : {node: nodeText(this.#runtime.nodeId), id: '0'},
      to: pidAddress(to),
      term: bytesToBase64(term),
    });
  }

  sendRegisteredMessage(from, name, message) {
    const term = encodeTerm(this.#runtime, message, {rejectIdentityTerms: true});
    if (term === null) {
      throw new TypeError('message to a server process cannot contain PIDs or references');
    }
    return this.#send({
      type: 'send',
      from: from ? pidAddress(from) : {node: nodeText(this.#runtime.nodeId), id: '0'},
      to: {node: 'server', name: Symbol.keyFor(name)},
      term: bytesToBase64(term),
    });
  }

  link(from, to) {
    return this.#send({type: 'link', from: pidAddress(from), to: pidAddress(to)});
  }

  unlink(from, to) {
    return this.#send({type: 'unlink', from: pidAddress(from), to: pidAddress(to)});
  }

  exitSignal(from, to, reason) {
    const term = encodeDistributedTerm(this.#runtime, reason);
    if (term === null) throw new TypeError('exit reason cannot be encoded for distribution');
    return this.#send({
      type: 'exit_signal', from: pidAddress(from), to: pidAddress(to), reason: bytesToBase64(term),
    });
  }

  monitor(from, to, reference) {
    return this.#send({
      type: 'monitor', from: pidAddress(from), to: pidAddress(to), ref: pidAddress(reference),
    });
  }

  demonitor(from, reference) {
    return this.#send({type: 'demonitor', from: pidAddress(from), ref: pidAddress(reference)});
  }

  get admitted() {
    return this.#ready;
  }

  #send(frame) {
    if (!this.ready) return false;
    if (this.#socket.bufferedAmount > MAX_TERM_BYTES) {
      this.#socket.close(1011, 'distribution backpressure');
      return false;
    }
    this.#socket.send(JSON.stringify(frame));
    return true;
  }

  #receive(data) {
    try {
      if (typeof data !== 'string') throw new TypeError('distribution frame must be text');
      const frame = JSON.parse(data);
      if (frame.type === 'challenge') {
        const maxTermDepth = frame.max_term_depth ?? DEFAULT_DISTRIBUTION_TERM_DEPTH;
        if (this.#challengeReceived ||
            frame.version !== VERSION || typeof frame.node !== 'string' ||
            !/^[0-9a-f]{32}$/.test(frame.node) ||
            !Number.isInteger(maxTermDepth) || maxTermDepth < 0 ||
            maxTermDepth > MAX_DISTRIBUTION_TERM_DEPTH) {
          throw new Error('distribution challenge negotiation failed');
        }
        this.#runtime.assignDistributionNodeId(frame.node);
        this.#maxTermDepth = maxTermDepth;
        this.#challengeReceived = true;
        this.#resolveOpen?.();
        return;
      }
      if (frame.type === 'application_message') {
        if (!this.#challengeReceived || frame.version !== VERSION) {
          throw new Error('unexpected distribution application message');
        }
        const bytes = base64ToBytes(frame.term);
        if (bytes.length > MAX_APPLICATION_MESSAGE_BYTES) {
          throw new RangeError('application message exceeds size limit');
        }
        const decoded = decodeDistributedTerm(this.#runtime, bytes, {
          safe: true,
          existingAtom: name => this.#runtime.hasKnownAtom(name),
          maxDepth: this.#maxTermDepth,
        });
        if (decoded.used !== bytes.length ||
            encodeTerm(this.#runtime, decoded.term,
              {distributed: true, rejectIdentityTerms: true}) === null) {
          throw new Error('invalid distribution application message term');
        }
        this.#runtime.receiveDistributionApplicationMessage(frame.to, decoded.term);
        return;
      }
      if (frame.type === 'welcome') {
        if (frame.version !== VERSION || typeof frame.node !== 'string' ||
            !/^[0-9a-f]{32}$/.test(frame.node) ||
            frame.node !== nodeText(this.#runtime.nodeId) || !this.#challengeReceived || this.#ready) {
          throw new Error('distribution protocol negotiation failed');
        }
        this.#ready = true;
        this.#runtime.distributionAccepted();
        return;
      }
      if (!this.ready) throw new Error('received a frame before distribution handshake');
      if (frame.type === 'registered') {
        const address = frame.pid;
        const pid = parsePidAddress(this.#runtime, address);
        const key = `${address.node}:${address.id}`;
        this.#registered.add(key);
        this.#runtime.receiveDistributedRegistered(pid);
        for (const waiter of this.#registrationWaiters.get(key) ?? []) waiter.resolve();
        this.#registrationWaiters.delete(key);
      } else if (frame.type === 'linked' || frame.type === 'unlinked') {
        this.#runtime.receiveDistributedLink(frame.to, parsePidAddress(this.#runtime, frame.from),
          frame.type === 'linked');
      } else if (frame.type === 'monitor_add' || frame.type === 'monitor_remove') {
        this.#runtime.receiveDistributedMonitor(frame.to, parsePidAddress(this.#runtime, frame.from),
          parseReferenceAddress(this.#runtime, frame.ref), frame.type === 'monitor_add');
      } else if (frame.type === 'deliver') {
        const from = parsePidAddress(this.#runtime, frame.from);
        const bytes = base64ToBytes(frame.term);
        const term = decodeDistributedTerm(this.#runtime, bytes, {maxDepth: this.#maxTermDepth});
        if (term.used !== bytes.length) throw new Error('trailing bytes in distributed term');
        this.#runtime.receiveDistributedMessage(frame.to, from, term.term);
      } else if (frame.type === 'exit') {
        this.#runtime.receiveDistributedExit(frame.to, parsePidAddress(this.#runtime, frame.from),
          this.#decode(frame.reason));
      } else if (frame.type === 'signal') {
        this.#runtime.receiveDistributedSignal(frame.to, parsePidAddress(this.#runtime, frame.from),
          this.#decode(frame.reason));
      } else if (frame.type === 'down') {
        this.#runtime.receiveDistributedDown(frame.to, parseReferenceAddress(this.#runtime, frame.ref),
          parsePidAddress(this.#runtime, frame.target),
          this.#decode(frame.reason));
      } else if (frame.type === 'error') {
        throw new Error(`distribution broker error: ${String(frame.reason)}`);
      } else {
        throw new Error(`unknown distribution frame type: ${String(frame.type)}`);
      }
    } catch (error) {
      this.#fail(error);
      if (this.#socket.readyState === globalThis.WebSocket.OPEN) {
        this.#socket.close(1002, 'invalid distribution frame');
      }
    }
  }

  #decode(value) {
    const bytes = base64ToBytes(value);
    const result = decodeDistributedTerm(this.#runtime, bytes, {maxDepth: this.#maxTermDepth});
    if (result.used !== bytes.length) throw new Error('trailing bytes in distributed term');
    return result.term;
  }

  #fail(error) {
    if (!this.#challengeReceived && this.#rejectOpen) {
      const reject = this.#rejectOpen;
      this.#resolveOpen = undefined;
      this.#rejectOpen = undefined;
      reject(error);
    }
    this.#onError(error);
  }

  #rejectRegistrationWaiters(error) {
    for (const waiters of this.#registrationWaiters.values()) {
      for (const waiter of waiters) waiter.reject(error);
    }
    this.#registrationWaiters.clear();
  }
}

export {MAX_TERM_BYTES, nodeText, pidAddress};
