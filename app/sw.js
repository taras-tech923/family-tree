/* App shell works offline. Strategy: serve from cache at once, refresh the cache in the background
   (so a new deploy shows up on the next open). Supabase API calls are never cached. */
var V = 'famtree-v6';
var SHELL = ['./', 'index.html', 'config.js', 'data.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-icon-512.png', 'icons/apple-touch-icon.png', 'icons/icon.svg', 'favicon.ico',
  'vendor/supabase-2.120.0.js'];
var EXTERNAL = /^(fonts\.googleapis\.com|fonts\.gstatic\.com)$/;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(V).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  var own = u.origin === location.origin;
  if (!own && !EXTERNAL.test(u.hostname)) return;
  /* the sign-in link comes back as ./?code=… or ./#…; serve the same cached page for it */
  var key = own ? (r.mode === 'navigate' ? new URL('./', location).href : u.origin + u.pathname) : r;
  e.respondWith(caches.open(V).then(function (c) {
    return c.match(key).then(function (hit) {
      var net = fetch(r).then(function (res) {
        if (res.ok || res.type === 'opaque') c.put(key, res.clone());
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    });
  }));
});
