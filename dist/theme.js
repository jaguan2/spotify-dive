(() => {
  let saved;
  try { saved = localStorage.getItem('wg-theme'); } catch {}
  document.documentElement.dataset.theme = saved === 'light' || saved === 'dark' ? saved : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
})();
