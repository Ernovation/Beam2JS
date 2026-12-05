import assert from 'node:assert/strict';
import {Runtime} from '../runtime/beam2js.mjs';
import {decodeDistributedTerm, encodeDistributedTerm, encodeTerm, decodeTerm} from '../runtime/otp/etf.mjs';
import {existingAtoms} from '../runtime/otp/erlang.mjs';
import {pidNodeId, pidSerial} from '../runtime/otp/term.mjs';

const sender = new Runtime();
const receiver = new Runtime();
const process = sender.spawnProcess('erlang', 'make_ref', []);
const reference = sender.makeRef();
const payload = sender.tuple([
  7n,
  sender.cons(process.pid, sender.nil()),
  sender.map([[reference, sender.tuple([process.pid, reference])], [1n, 2n]]),
]);

assert.notEqual(sender.nodeId, receiver.nodeId);
const atomCount = existingAtoms.size;
const bytes = encodeDistributedTerm(sender, payload);
const {term, used} = decodeDistributedTerm(receiver, bytes);
assert.equal(used, bytes.length);
assert.equal(receiver.equalExact(term, payload), true);
assert.equal(existingAtoms.size, atomCount, 'session identifiers must not enter the atom table');

const safeAtomName = 'distribution_safe_atom_test';
receiver.atom(safeAtomName);
const safeAtomBytes = encodeDistributedTerm(sender, sender.atom(safeAtomName));
assert.equal(decodeDistributedTerm(receiver, safeAtomBytes, {
  safe: true, existingAtom: name => name === safeAtomName,
}).term, receiver.atom(safeAtomName));
const unknownAtomName = 'distribution_unknown_atom_test';
const unknownAtomBytes = encodeDistributedTerm(sender, sender.atom(unknownAtomName));
assert.throws(() => decodeDistributedTerm(receiver, unknownAtomBytes, {
  safe: true, existingAtom: name => name === safeAtomName,
}), /unsafe atom/);

const transportedPid = receiver.listHead(receiver.tupleElement(term, 2));
const transportedRef = receiver.mapEntries(receiver.tupleElement(term, 3))
  .find(([key]) => receiver.isType('is_reference', key))[0];
assert.equal(pidNodeId(transportedPid[1]), sender.nodeId);
assert.equal(pidSerial(transportedPid[1]), pidSerial(process.pid[1]));
assert.equal(receiver.lookupPidNode(sender.nodeId, pidSerial(process.pid[1])), transportedPid);
assert.equal(receiver.lookupRefNode(sender.nodeId, pidSerial(reference[1])), transportedRef);
assert.equal(receiver.equalExact(transportedRef, reference), true);
assert.equal(encodeTerm(receiver, transportedPid), null,
  'standard ETF must not erase a remote PID owner');
assert.equal(encodeTerm(sender, process.pid, {rejectIdentityTerms: true}), null);
assert.equal(encodeTerm(sender, reference, {rejectIdentityTerms: true}), null);
assert.equal(sender.equalExact(decodeTerm(sender, encodeTerm(sender, process.pid)).term, process.pid), true);

await process.result;

const OriginalWebSocket = globalThis.WebSocket;
const sockets = [];
class MockWebSocket {
  static OPEN = 1;
  readyState = 0;
  bufferedAmount = 0;
  #listeners = new Map();
  sent = [];

  constructor() {
    sockets.push(this);
    queueMicrotask(() => this.#dispatch('message', {
      data: JSON.stringify({type: 'challenge', version: 1, node: 'a'.repeat(32)}),
    }));
  }

  addEventListener(type, listener) {
    const listeners = this.#listeners.get(type) ?? [];
    listeners.push(listener);
    this.#listeners.set(type, listeners);
  }

  send(data) {
    this.sent.push(data);
    const frame = JSON.parse(data);
    if (frame.type === 'hello') {
      queueMicrotask(() => this.#dispatch('message', {
        data: JSON.stringify({type: 'welcome', version: 1, node: frame.node}),
      }));
    } else if (frame.type === 'register') {
      queueMicrotask(() => this.#dispatch('message', {
        data: JSON.stringify({type: 'registered', pid: frame.pid}),
      }));
    }
  }

  close(code = 1000) {
    this.readyState = 3;
    this.#dispatch('close', {code});
  }

  #dispatch(type, event) {
    for (const listener of this.#listeners.get(type) ?? []) listener(event);
  }
}

try {
  globalThis.WebSocket = MockWebSocket;
  const client = new Runtime();
  await client.connectDistribution('ws://localhost/dist');
  assert.equal(sockets[0].sent.length, 0,
    'JavaScript transport should not authenticate before Erlang requests it');
  const usernameBytes = new TextEncoder().encode('test-user');
  const passwordBytes = new TextEncoder().encode('test-password');
  const authenticated = await client.invokeAsync('beam2js_dist', 'authenticate', [
    client.bitstring(usernameBytes, usernameBytes.length * 8),
    client.bitstring(passwordBytes, passwordBytes.length * 8),
  ]);
  assert.equal(authenticated, client.atom('ok'));
  const hello = JSON.parse(sockets[0].sent[0]);
  assert.deepEqual(hello.authentication, {username: 'test-user', password: 'test-password'});
  const tokenProcess = client.spawnProcess('erlang', 'abs', [-1n]);
  assert.equal(await client.invokeAsync('beam2js_dist', 'await_registration', [tokenProcess.pid]),
    client.atom('ok'));
  const pidToken = await client.invokeAsync('beam2js_dist', 'pid_to_token', [tokenProcess.pid]);
  const tokenPid = await client.invokeAsync('beam2js_dist', 'token_to_pid', [pidToken]);
  assert.equal(client.equalExact(tokenPid, tokenProcess.pid), true);
  await tokenProcess.result;
  const name = client.atom('server_receiver');
  const serverNode = client.bitstring(new TextEncoder().encode('server'), 48);
  const destination = client.tuple([name, serverNode]);
  const message = client.tuple([client.atom('server_message'), 42n]);
  assert.equal(client.sendPidMessage(destination, message), message);
  const sent = JSON.parse(sockets[0].sent.at(-1));
  assert.deepEqual(sent.to, {node: 'server', name: 'server_receiver'});
  const encoded = Uint8Array.from(atob(sent.term), character => character.charCodeAt(0));
  assert.equal(client.equalExact(decodeTerm(client, encoded).term, message), true);
  assert.throws(() => client.sendPidMessage(destination, client.makeRef()),
    /cannot contain PIDs or references/);
  client.disconnectDistribution();
} finally {
  globalThis.WebSocket = OriginalWebSocket;
}

console.log('Distributed PID/reference identity and custom term tags verified');
