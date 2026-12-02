/* Service Worker der Admin-PWA.
   Zwei Aufgaben:
     1. Push-Benachrichtigungen empfangen und anzeigen
     2. die App-Shell cachen, damit ein bereits geladener Stand auch ohne Netz
        noch lesbar ist. API-Antworten werden NICHT gecached - Meldungsinhalte
        sollen nicht im Browser-Cache des Geraets liegenbleiben. */

var CACHE = 'sis-admin-v1';
var SHELL = [
  '/admin/',
  '/admin/dashboard.html',
  '/admin/admin.css',
  '/admin/admin.js',
  '/admin/login.js',
  '/admin/manifest.webmanifest',
  '/admin/icons/icon.svg',
  '/admin/icons/icon-192.png',
  '/admin/icons/icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
      .catch(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/admin/api/') === 0) return;   // nie cachen
  if (url.pathname.indexOf('/admin/') !== 0) return;

  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        return hit || caches.match('/admin/dashboard.html');
      });
    })
  );
});

// ------------------------------------------------------------------- Push
self.addEventListener('push', function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : '' }; }

  var title = data.title || 'Awareness';
  var options = {
    body: data.body || '',
    tag: data.tag || 'awareness',
    renotify: true,
    requireInteraction: !!data.emergency,
    icon: '/admin/icons/icon-192.png',
    badge: '/admin/icons/badge-96.png',
    vibrate: data.emergency ? [200, 80, 200, 80, 400] : [120],
    data: { url: data.url || '/admin/dashboard.html' }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || '/admin/dashboard.html';
  var match = target.match(/#report-(\d+)/);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var client = list[i];
        if (client.url.indexOf('/admin/') !== -1 && 'focus' in client) {
          client.postMessage(match ? { type: 'open-report', id: match[1] } : { type: 'refresh' });
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});
