for (const viewer of document.querySelectorAll('[data-erlang-source]')) {
  const code = viewer.querySelector('code');
  const path = viewer.dataset.erlangSource;
  if (!code || !path) continue;
  fetch(path)
    .then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    })
    .then(source => { code.textContent = source; })
    .catch(error => { code.textContent = `Unable to load source: ${error.message}`; });
}
