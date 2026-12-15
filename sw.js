/* Service worker בסיסי: שומר את קבצי האפליקציה כדי שתיפתח גם בלי אינטרנט.
 * הנתונים עצמם נשמרים ב-localStorage ולא עוברים דרכו.
 * בכל שינוי בקבצים מעלים את מספר הגרסה כדי שהמטמון יתעדכן. */
const CACHE = 'vaad-habayit-v11';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './js/store.js',
  './js/messages.js',
  './js/pdf.js',
  './js/ui/core.js',
  './js/ui/actions.js',
  './js/ui/views-main.js',
  './js/ui/views-admin.js',
  './js/ui/dialogs.js',
  './js/ui/io.js',
  './js/ui/main.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('vaad-habayit-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// רשת קודם (כדי לקבל עדכונים), ובלי אינטרנט: מהמטמון
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
