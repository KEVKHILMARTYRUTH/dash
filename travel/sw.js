/* Trip Deck offline helper. It keeps a copy of the app's own files, never your trips.
   It controls only this folder, and only ever touches caches whose names start with "travel-app-",
   because other apps share this web address. */
const CACHE = 'travel-app-1';
const PAGE = new URL('./', self.location).href;
const FILES = ['./', 'manifest.webmanifest', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('travel-app-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

/* Fetches the newest page. If it differs from the saved copy, saves it and tells the open app. */
async function update() {
  const c = await caches.open(CACHE), old = await c.match(PAGE), res = await fetch(PAGE, { cache: 'no-cache' });
  if (!res.ok) return;
  const copy = res.clone(), changed = !old || await old.text() !== await res.text();
  if (!changed) return;
  await c.put(PAGE, copy);
  if (old) for (const w of await self.clients.matchAll()) w.postMessage('travel-update');
}

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), clean = (u.origin + u.pathname).replace(/index\.html$/, '');
  if (e.request.method !== 'GET' || !clean.startsWith(PAGE)) return;
  if (e.request.mode === 'navigate' && clean === PAGE) {
    // Open instantly from the saved copy, then look for a newer one in the background.
    e.waitUntil(new Promise(r => setTimeout(r, 1500)).then(update).catch(() => {}));
    e.respondWith(caches.open(CACHE).then(c => c.match(PAGE)).then(hit => hit || fetch(e.request)));
  } else if (FILES.some(f => f !== './' && clean === new URL(f, PAGE).href)) {
    e.respondWith(caches.open(CACHE).then(c => c.match(clean)).then(hit => hit || fetch(e.request)));
  }
  // Everything else, including the Refresh button's check, goes straight to the network.
});
