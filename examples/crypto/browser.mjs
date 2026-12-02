import {Runtime} from '../../runtime/beam2js.mjs';
import '../source-viewer.mjs';

const runtime = new Runtime({moduleBaseURL: new URL('/modules/', document.baseURI)});
const process = runtime.spawnProcess('crypto_demo', 'listen', []);
process.result.catch(error => console.error('Erlang crypto workbench stopped:', error));
window.addEventListener('pagehide', () => {
  if (runtime.isProcessAlive(process.pid)) runtime.terminateProcess(process.pid, runtime.atom('normal'));
}, {once: true});
