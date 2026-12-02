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
assert.equal(sender.equalExact(decodeTerm(sender, encodeTerm(sender, process.pid)).term, process.pid), true);

await process.result;
console.log('Distributed PID/reference identity and custom term tags verified');
