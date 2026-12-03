import {startBrowserIEx} from '../../runtime/browser-shell.mjs';

const status = document.getElementById('status');
export let shell;
try {
  shell = await startBrowserIEx(document.getElementById('terminal'), {
    moduleBaseURL: new URL('/modules/', document.baseURI),
    fileBaseURL: new URL('/', document.baseURI),
    onProcessError: (_pid, error) => { status.textContent = `Elixir process failed: ${error.message}`; console.error(error); },
    onHalt: code => { status.textContent = `IEx halted (${code})`; void shell.stop(); },
  });
  status.textContent = 'IEx running. Enter evaluates an Elixir expression; arrow keys edit and recall history.';
  document.getElementById('stop').addEventListener('click', async () => {
    await shell.stop(); status.textContent = 'IEx stopped.';
  });
  window.addEventListener('pagehide', () => { void shell.stop(); }, {once: true});
} catch (error) {
  status.textContent = `Could not start IEx: ${error.message}`;
  console.error(error);
}
