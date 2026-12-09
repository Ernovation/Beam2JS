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

const nestedTuple = depth => {
  let term = sender.atom('true');
  for (let i = 0; i < depth; i++) term = sender.tuple([term]);
  return term;
};
const depthLimitBytes = encodeTerm(sender, nestedTuple(64));
assert.equal(decodeTerm(receiver, depthLimitBytes).used, depthLimitBytes.length);
const beyondDefaultDepth = encodeTerm(sender, nestedTuple(65));
assert.throws(() => decodeTerm(receiver, beyondDefaultDepth),
  /term nesting limit exceeded/);
assert.equal(decodeTerm(receiver, beyondDefaultDepth, {maxDepth: 80}).used,
  beyondDefaultDepth.length);
assert.equal(await sender.invokeAsync('beam2js_dist', 'term_depth', [nestedTuple(65)]), 65n);
let flatList = sender.nil();
for (let i = 370; i >= 300; i--) flatList = sender.cons(BigInt(i), flatList);
assert.equal(await sender.invokeAsync('beam2js_dist', 'term_depth', [flatList]), 1n);

const chainedListBytes = Uint8Array.from([
  131,
  ...Array.from({length: 70}, (_, i) => [108, 0, 0, 0, 1, 97, i + 1]).flat(),
  106,
]);
const decodedChainedList = decodeTerm(receiver, chainedListBytes);
assert.equal(decodedChainedList.used, chainedListBytes.length);
let expectedChainedList = receiver.nil();
for (let i = 70; i > 0; i--) expectedChainedList = receiver.cons(BigInt(i), expectedChainedList);
assert.equal(receiver.equalExact(decodedChainedList.term, expectedChainedList), true,
  'list tails are continuations, not nested terms');

await process.result;

const OriginalWebSocket = globalThis.WebSocket;
const sockets = [];
let client;
class MockWebSocket {
  static OPEN = 1;
  readyState = 0;
  bufferedAmount = 0;
  #listeners = new Map();
  sent = [];

  constructor() {
    sockets.push(this);
    queueMicrotask(() => this.#dispatch('message', {
      data: JSON.stringify({type: 'challenge', version: 1, node: 'a'.repeat(32),
        max_term_depth: 80}),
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
    if (frame.type === 'application_message') {
      const requestBytes = Uint8Array.from(atob(frame.term), character => character.charCodeAt(0));
      const request = decodeDistributedTerm(client, requestBytes, {safe: true}).term;
      const admit = client.isType('is_tuple', request) &&
        client.tupleElement(request, 1) === client.atom('application_accept');
      let nestedResponse = client.atom('ok');
      for (let i = 0; i < 65; i++) nestedResponse = client.tuple([nestedResponse]);
      const response = client.tuple([client.atom('application_reply'), nestedResponse]);
      const responseBytes = encodeDistributedTerm(client, response);
      if (admit) this.#dispatch('message', {
        data: JSON.stringify({type: 'welcome', version: 1, node: frame.node}),
      });
      this.#dispatch('message', {data: JSON.stringify({type: 'application_message', version: 1,
        to: frame.from, term: btoa(String.fromCharCode(...responseBytes))})});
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
  client = new Runtime();
  await client.connectDistribution('ws://localhost/dist');
  assert.equal(sockets[0].sent.length, 0,
    'JavaScript transport should not send application messages before Erlang requests it');
  const oversized = client.bitstring(new Uint8Array(64 * 1024 + 1), (64 * 1024 + 1) * 8);
  await assert.rejects(client.invokeAsync('beam2js_dist', 'send', [oversized]), /badarg/);
  assert.equal(sockets[0].sent.length, 0, 'oversized application terms must not reach the socket');
  assert.equal(await client.invokeAsync('beam2js_dist', 'send', [
    client.tuple([client.atom('application_request'), 0n, client.atom('application_payload')]),
  ]), client.atom('ok'));
  assert.equal(client.distributionConnected, false, 'a server application reply must not admit by itself');
  assert.equal(await client.invokeAsync('beam2js_dist', 'send', [
    client.tuple([client.atom('application_accept'), 1n, client.atom('application_payload')]),
  ]), client.atom('ok'));
  const applicationFrame = JSON.parse(sockets[0].sent[0]);
  assert.equal(applicationFrame.type, 'application_message');
  const request = decodeDistributedTerm(client,
    Uint8Array.from(atob(applicationFrame.term), character => character.charCodeAt(0)), {safe: true}).term;
  assert.equal(client.tupleElement(request, 1), client.atom('application_request'));
  assert.equal(typeof applicationFrame.from.node, 'string');
  assert.equal(typeof applicationFrame.from.id, 'string');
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

console.log('Distributed identity, generic application messages, and custom term tags verified');
