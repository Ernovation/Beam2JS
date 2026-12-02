import {Runtime} from '../../runtime/beam2js.mjs';
import '../source-viewer.mjs';

const runtime = new Runtime({moduleBaseURL: new URL('/modules/', document.baseURI)});
const process = runtime.spawnProcess('gomoku', 'listen', []);
const status = document.getElementById('connection-status');
process.result.then(
  () => { status.textContent = 'Game ready'; },
  error => { status.textContent = 'Game stopped'; console.error('Gomoku process failed:', error); },
);
window.addEventListener('pagehide', () => {
  if (runtime.isProcessAlive(process.pid)) runtime.terminateProcess(process.pid, runtime.atom('normal'));
}, {once: true});
