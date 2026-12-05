import {decodeDistributedTerm, encodeDistributedTerm, encodeTerm} from './otp/etf.mjs';
import {pidNodeId, pidSerial} from './otp/term.mjs';

const VERSION = 1;
const MAX_TERM_BYTES = 760 * 1024;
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
  #resolve;
  #reject;
  #settled = false;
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
    this.#socket.addEventListener('open', () => {
      this.#socket.send(JSON.stringify({type: 'hello', version: VERSION}));
    });
    this.#socket.addEventListener('message', event => this.#receive(event.data));
    this.#socket.addEventListener('error', () => {
      this.#fail(new Error('distribution WebSocket failed'));
    });
    this.#socket.addEventListener('close', event => {
      this.#closed = true;
      const error = new Error(`distribution WebSocket closed (${event.code})`);
      this.#rejectRegistrationWaiters(error);
      if (!this.#settled) this.#fail(error);
      else this.#runtime.distributionClosed();
    });
  }

  get ready() {
    return this.#ready && !this.#closed;
  }

  connect() {
    if (this.#resolve) throw new Error('distribution connection already started');
    return new Promise((resolve, reject) => {
      this.#resolve = resolve;
      this.#reject = reject;
    });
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
      if (frame.type === 'welcome') {
        if (frame.version !== VERSION || typeof frame.node !== 'string' ||
            !/^[0-9a-f]{32}$/.test(frame.node)) {
          throw new Error('distribution protocol negotiation failed');
        }
        this.#runtime.assignDistributionNodeId(frame.node);
        this.#ready = true;
        this.#settled = true;
        this.#resolve();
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
        const term = decodeDistributedTerm(this.#runtime, bytes);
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
    const result = decodeDistributedTerm(this.#runtime, bytes);
    if (result.used !== bytes.length) throw new Error('trailing bytes in distributed term');
    return result.term;
  }

  #fail(error) {
    if (this.#settled) {
      this.#onError(error);
      return;
    }
    this.#settled = true;
    this.#reject(error);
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
