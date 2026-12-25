// Keeps a copy of the app on the device, so Grecko still opens on a weak or lost connection.
// The network always wins when it answers in time, so new versions show up normally.
const CACHE_NAME = 'grecko-v2';
const SHELL = '/';
const NETWORK_WAIT_MS = 4000;

const OFFLINE_PAGE = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Grecko</title></head>
<body style="margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:#020617;color:#f8fafc;font-family:sans-serif;text-align:center">
<h1 style="margin:0">No connection</h1><p style="margin:0;color:#94a3b8">Check your internet, then try again.</p>
<button onclick="location.reload()" style="padding:12px 24px;border:0;border-radius:12px;background:#2563EB;color:#fff;font-size:16px">Try again</button>
</body></html>`;

// Save a page together with the files it needs, then drop files from older versions.
async function saveShell(response) {
  if (!response.ok || !(response.headers.get('content-type') || '').includes('text/html')) return;
  const cache = await caches.open(CACHE_NAME);
  const html = await response.clone().text();
  const assets = [...new Set(html.match(/\/assets\/[^"'\s]+/g) || [])];
  for (const asset of assets) {
    if (!(await cache.match(asset))) await cache.add(asset);
  }
  // Only after its files are saved, so the saved page always works.
  await cache.put(SHELL, response);
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/assets/') && !assets.includes(pathname)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // A failed download must not stop this version from installing.
  event.waitUntil(fetch(SHELL, { cache: 'no-cache' }).then(saveShell).catch(() => {}));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

async function openApp(network) {
  const cached = await caches.match(SHELL);
  if (cached) {
    const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), NETWORK_WAIT_MS));
    return Promise.race([network.catch(() => cached), timeout]);
  }
  return network.catch(() => new Response(OFFLINE_PAGE, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  }));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Logins, database calls, payments and other sites are left alone.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' && url.pathname === SHELL) {
    const network = fetch(request);
    event.waitUntil(network.then((res) => saveShell(res.clone())).catch(() => {}));
    event.respondWith(openApp(network));
  } else if (url.pathname.startsWith('/assets/')) {
    // These names change with every version, so a saved copy is never out of date.
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
  }
});
