// Offline support for the installed app (phone home screen or laptop window).
// It only keeps a copy of the app's own files (code, styles, icons) so the app opens without a
// connection. It never sees your money: the vault lives in the browser's storage, encrypted, and
// backup files you open are read straight from your device, never through here.
// Every file is fetched fresh when there is a connection, so an update shows up on the next open;
// the saved copy is only used when the network is not there.
// The page is kept under "./": some hosts redirect /index.html to the bare address, and a
// redirected page must never be handed to the browser as the app.
const CACHE = 'money-vault-app';
const PAGE = './';

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // the page itself, then every file it loads, with the exact ?v= it asks for
    const res = await fetch(PAGE, { cache: 'no-cache' });
    const html = await res.clone().text();
    await cache.put(PAGE, await clean(res));
    const files = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map(m => m[1]).filter(u => !u.startsWith('data'));
    await Promise.all(['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable.png', ...files].map(u =>
      fetch(u, { cache: 'no-cache' }).then(async r => r.ok && cache.put(u, await clean(r))).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// a response that came through a redirect is copied into a plain one, which browsers accept
async function clean(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  // only the app's own files; the exchange-rate and email-alert calls go straight out as before
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const page = req.mode === 'navigate';
  e.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) {
        const copy = await clean(res.clone());
        (await caches.open(CACHE)).put(page ? PAGE : req, copy);
      }
      return page ? clean(res) : res;
    } catch {
      const hit = page ? await caches.match(PAGE) : await caches.match(req);
      return hit || Response.error();
    }
  })());
});
