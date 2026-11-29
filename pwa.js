// Lets Chrome (and Edge) install Axis Variations as an app: its own window and taskbar icon, and
// the "Open in app" button in the address bar once it is installed. Loaded before sign-in, because
// the browser offers the install only once and early.
//
// Any button marked data-install-app shows while the browser is offering the install, and asks for
// it when clicked. Chrome's own install icon (the screen-with-arrow at the right of the address bar)
// and the ⋮ menu → "Cast, save and share" → "Install page as app" work too.
(function () {
  if (!('serviceWorker' in navigator)) return;
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (location.protocol !== 'https:' && !local) return;   // the offline copy (file:) is not an app

  navigator.serviceWorker.register('/sw.js').catch(() => {});

  let offer = null;
  const buttons = () => document.querySelectorAll('[data-install-app]');
  const showButtons = on => buttons().forEach(b => { b.hidden = !on; });

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();              // keep the offer for the button rather than a pop-up
    offer = e;
    showButtons(true);
  });
  window.addEventListener('appinstalled', () => { offer = null; showButtons(false); });

  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-install-app]');
    if (!b || !offer) return;
    const asked = offer;
    offer = null;
    showButtons(false);
    // an offer can be used once; if it is turned down, Chrome offers again later and the button returns
    asked.prompt();
  });
})();
