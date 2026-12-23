// Prevent flash of wrong theme before main module boots (external file for strict CSP)
(function () {
  try {
    var mode = localStorage.getItem('identika.themeMode') || 'SYSTEM';
    var isDark =
      mode === 'DARK' ||
      (mode === 'SYSTEM' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    var meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', isDark ? '#0d0f14' : '#f7f8fa');
  } catch (e) {}
})();
