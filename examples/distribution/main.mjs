import {Runtime} from '../../runtime/beam2js.mjs';
import '../source-viewer.mjs';
import {decodeDistributedTerm, encodeDistributedTerm} from '../../runtime/otp/etf.mjs';
import {pidAddress} from '../../runtime/distribution.mjs';

const runtime = new Runtime({moduleBaseURL: new URL('/modules/', document.baseURI)});
const status = document.getElementById('status');
const localPid = document.getElementById('local-pid');
const peerPid = document.getElementById('peer-pid');
const peerForm = document.getElementById('peer-form');
const connectPeer = document.getElementById('connect-peer');
const peersElement = document.getElementById('peers');
const form = document.getElementById('send-form');
const messageInput = document.getElementById('message');
const messages = document.getElementById('messages');
if (!status || !localPid || !peerPid || !peerForm || !connectPeer || !peersElement ||
    !form || !messageInput || !messages) {
  throw new Error('Distribution demo controls not found');
}

const endpoint = new URL('/dist', document.baseURI);
endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
const peers = new Map();
let receiver;
let stopped = false;

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

function pidToken(pid) {
  return toBase64(encodeDistributedTerm(runtime, pid));
}

function pidLabel(pid) {
  const address = pidAddress(pid);
  return `${address.node}:${address.id}`;
}

function termLabel(term) {
  if (runtime.isType('is_atom', term)) return Symbol.keyFor(term) ?? String(term);
  return String(term);
}

function addMessage(text) {
  const item = document.createElement('li');
  item.textContent = text;
  messages.append(item);
}

function updatePeer(peer) {
  const details = Object.entries(peer.reasons)
    .map(([kind, reason]) => `${kind}: ${reason}`)
    .join(', ');
  peer.state.textContent = details || (peer.ready ? 'linked and monitored' : 'connecting');
  peer.sendButton.disabled = !peer.ready || peer.closed;
}

function watchPeer(peer, kind, handle) {
  void handle.result.then(result => {
    if (runtime.isType('is_tuple', result) && runtime.tupleSize(result) === 2) {
      peer.reasons[kind] = termLabel(runtime.tupleElement(result, 2));
    } else {
      peer.reasons[kind] = termLabel(result);
    }
    if (peer.reasons.monitor === 'noconnection' || peer.reasons.link === 'noconnection') {
      peer.closed = true;
    }
    updatePeer(peer);
  }, error => {
    if (!stopped) {
      peer.reasons[kind] = `error: ${error.message}`;
      peer.closed = true;
      updatePeer(peer);
    }
  });
}

async function addPeer(pid) {
  const key = pidLabel(pid);
  if (peers.has(key)) {
    status.textContent = `Peer ${key} is already connected.`;
    return;
  }
  const peer = {pid, ready: false, closed: false, reasons: {}};
  const row = document.createElement('li');
  const label = document.createElement('code');
  const state = document.createElement('span');
  const sendButton = document.createElement('button');
  label.textContent = key;
  state.textContent = 'connecting';
  state.dataset.peerState = 'true';
  sendButton.type = 'button';
  sendButton.textContent = 'Send';
  sendButton.disabled = true;
  row.append(label, ' ', state, ' ', sendButton);
  peersElement.append(row);
  peer.state = state;
  peer.sendButton = sendButton;
  peers.set(key, peer);
  sendButton.addEventListener('click', () => sendMessage(peer));

  const monitor = runtime.spawnProcess('distribution_demo', 'monitor_peer', [pid]);
  const link = runtime.spawnProcess('distribution_demo', 'link_peer', [pid]);
  try {
    await Promise.all([
      runtime.waitForDistributionRegistration(monitor.pid),
      runtime.waitForDistributionRegistration(link.pid),
    ]);
    peer.ready = true;
    updatePeer(peer);
    watchPeer(peer, 'monitor', monitor);
    watchPeer(peer, 'link', link);
    status.textContent = `Connected to ${key}. Add another peer or send a message.`;
  } catch (error) {
    peer.reasons.monitor = `error: ${error.message}`;
    peer.closed = true;
    updatePeer(peer);
  }
}

function receivePeerPid(value) {
  try {
    const bytes = fromBase64(value.trim());
    const result = decodeDistributedTerm(runtime, bytes);
    if (result.used !== bytes.length || !runtime.isType('is_pid', result.term)) {
      throw new Error('invalid peer PID');
    }
    void addPeer(result.term);
    peerPid.value = '';
  } catch (error) {
    status.textContent = `Peer connection failed: ${error.message}`;
  }
}

function sendMessage(peer) {
  if (!receiver || !peer.ready || peer.closed) return;
  const text = messageInput.value;
  const bytes = new TextEncoder().encode(text);
  const message = runtime.tuple([
    runtime.atom('chat'),
    receiver.pid,
    runtime.bitstring(bytes, bytes.length * 8),
  ]);
  try {
    runtime.sendPidMessage(peer.pid, message, false, receiver.pid);
    addMessage(`Sent to ${pidLabel(peer.pid)}: ${text}`);
    messageInput.select();
  } catch (error) {
    status.textContent = `Send failed: ${error.message}`;
  }
}

async function startReceiver() {
  try {
    receiver = runtime.spawnProcess('distribution_demo', 'receive_message', []);
    await runtime.waitForDistributionRegistration(receiver.pid);
    localPid.value = pidToken(receiver.pid);
    connectPeer.disabled = false;
    status.textContent = 'Ready. Paste a peer token to connect.';
    await receiver.result;
  } catch (error) {
    if (!stopped) {
      status.textContent = `Receiver failed: ${error.message}`;
      console.error('Distribution demo receiver failed:', error);
    }
  }
}

peerForm.addEventListener('submit', event => {
  event.preventDefault();
  receivePeerPid(peerPid.value);
});

function stop() {
  if (stopped) return;
  stopped = true;
  connectPeer.disabled = true;
  for (const peer of peers.values()) peer.sendButton.disabled = true;
  runtime.disconnectDistribution();
}

window.addEventListener('pagehide', stop);
try {
  await runtime.connectDistribution(endpoint);
  void startReceiver();
} catch (error) {
  status.textContent = `Connection failed: ${error.message}`;
}
