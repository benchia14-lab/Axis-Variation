// The service worker that makes Axis Variations installable as an app (Chrome's "Install" and
// "Open in app"). It caches nothing: every page and file still comes from the site, so a deploy is
// live on the next reload exactly as before. All it adds is a plain message, instead of the
// browser's own error page, when a page is opened with no connection.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

const OFFLINE = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Axis Variations</title>' +
  '<style>body{font:15px system-ui,sans-serif;color:#2A4258;background:#f2f2f2;text-align:center;margin:0;padding:30vh 16px 0}' +
  'h1{font-size:20px;margin:0 0 8px}p{color:#6b7280;margin:0}</style></head><body>' +
  '<h1>No connection</h1><p>Axis Variations needs the internet. Reconnect, then reload (Ctrl+R).</p></body></html>';

self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;   // everything else goes straight to the network
  e.respondWith(fetch(e.request).catch(() =>
    new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
