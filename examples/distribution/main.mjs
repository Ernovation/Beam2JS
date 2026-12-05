import {Runtime} from '../../runtime/beam2js.mjs';
import '../source-viewer.mjs';

const runtime = new Runtime({moduleBaseURL: new URL('/modules/', document.baseURI)});
const status = document.getElementById('status');
if (!status) throw new Error('Distribution demo status element not found');

const endpoint = new URL('/dist', document.baseURI);
endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';

try {
  await runtime.connectDistribution(endpoint);
  const application = runtime.spawnProcess('distribution_demo', 'start', []);
  void application.result.catch(error => {
    status.textContent = `Distribution demo failed: ${error.message}`;
    console.error('Distribution demo failed:', error);
  });
} catch (error) {
  status.textContent = `Distribution transport failed: ${error.message}`;
}

window.addEventListener('pagehide', () => runtime.disconnectDistribution());
