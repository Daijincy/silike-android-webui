// SPDX-License-Identifier: Apache-2.0
// Service worker (docs/darwin/web/DESIGN.md "Installed page"): it answers the page's shell and
// nothing else, so a page added to a home screen opens without a network once it has been prepared.
//
// The shell is the document, its scripts and Worker scripts, the stylesheet, the manifest and icons,
// and prepared.json. Each is asked from the network first and a copy kept; without a network the copy
// answers. The runtime and the system image are not answered here: the page keeps both in its own
// storage (preparation.js), and the browser port found that answering .wasm from Cache Storage costs
// compiled code (docs/web/DESIGN.md "Service worker"). On a host that cannot send COOP/COEP a shell
// response gets them added.
//
// No skipWaiting and no clients.claim: a new version waits until the pages of the old one are closed,
// so a running page never loses the worker that answered it.
const SHELL = 'silike-shell';
const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-site',
};
const DESTINATIONS = new Set(['document', 'script', 'worker', 'manifest', 'image', 'style', 'font']);
const NAMED = ['prepared.json', 'resume_image.js', 'prepare_image.js', 'manifest.webmanifest',
               'icon-180.png', 'icon-192.png', 'icon-512.png'];

function isolated(response) {
  if (response.headers.has('Cross-Origin-Embedder-Policy')) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(ISOLATION)) headers.set(key, value);
  return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
}

// A document is kept under its path: its query (?timing=1) and hash are the page's.
const keyOf = url => url.origin + url.pathname;

async function keep(key, response) {
  await (await caches.open(SHELL)).put(key, response);
}

async function shell(event, key) {
  try {
    const response = await fetch(event.request);
    if (response.ok && response.type === 'basic') event.waitUntil(keep(key, response.clone()).catch(() => {}));
    return isolated(response);
  } catch (error) {
    const kept = await caches.match(key, {cacheName: SHELL}) ??
                 (event.request.mode === 'navigate' ? await caches.match(self.registration.scope, {cacheName: SHELL}) : undefined);
    if (kept) return isolated(kept);
    throw error;
  }
}

// An installed version fetches the shell itself: the document, what its tags and modules name on this
// origin, and the files the page asks for by name.
async function precache() {
  const scope = self.registration.scope;
  const page = await fetch(scope);
  if (!page.ok) return;
  const urls = new Set(NAMED.map(name => new URL(name, scope).href));
  const pending = [[scope, page.clone()]];
  while (pending.length) {
    const [base, response] = pending.shift();
    const body = await response.text();
    for (const match of body.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"|\bfrom\s+'(\.\/[^']+)'/g)) {
      const url = new URL(match[1] ?? match[2], base);
      if (url.origin === self.location.origin && url.href !== scope && !url.pathname.endsWith('.wasm') && !urls.has(url.href)) {
        urls.add(url.href);
        if (url.pathname.endsWith('.js')) {
          const script = await fetch(url).catch(() => null);
          if (script?.ok) pending.push([url.href, script]);
        }
      }
    }
  }
  await keep(scope, page);
  for (const url of urls) {
    const response = await fetch(url).catch(() => null);
    if (response?.ok && response.type === 'basic') await keep(url, response);
  }
}
self.addEventListener('install', event => event.waitUntil(precache().catch(() => {})));

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
  if (url.pathname.endsWith('.wasm') || url.pathname.includes('/runtime/') || url.pathname.includes('/root-image/')) return;
  if (request.mode === 'navigate' || DESTINATIONS.has(request.destination) || url.pathname.endsWith('/prepared.json')) {
    event.respondWith(shell(event, keyOf(url)));
  }
});
