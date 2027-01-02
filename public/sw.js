/* PICL Plant Dashboards service worker.
   Rule: live data is never cached. Pages are network-first so every open shows the latest copy;
   the cache is only a fallback when the phone or PC is offline. /api/* is never touched. */
const VERSION = 'picl-v2';
const SHELL = ['/', '/logo.png', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest', '/offline.html'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // dashboards on other sites: browser handles
  if (url.pathname.startsWith('/api/')) return;                        // login + data: always live, never cached

  if (req.mode === 'navigate') {                                       // the portal page: network first
    e.respondWith(
      fetch(req, { cache: 'no-cache' }) // asks "changed?": unchanged page = tiny 304, not a full download
        .then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put('/', copy)); return r; })
        .catch(() => caches.match('/').then(r => r || caches.match('/offline.html')))
    );
    return;
  }
  e.respondWith(                                                       // icons, logo: cache, refresh in background
    caches.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r.ok) caches.open(VERSION).then(c => c.put(req, r.clone())); return r; }).catch(() => hit);
      return hit || net;
    })
  );
});

self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });
