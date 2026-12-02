'use strict';
/* =============================================================================================================
   NodeFlow service worker: makes the IDE start without a network after the first visit.

   WHAT IT DOES
   - Stores the application files (the "shell" listed below) in ONE versioned cache and serves them from it.
   - Never touches anything else: other origins, non-GET requests and every URL that is not a shell file go
     straight to the network. It never reads or writes localStorage or IndexedDB (the service worker cannot
     reach localStorage at all), so projects, settings and the autosaved working copy are never affected.
   - Never caches program output, .nf files or exported projects: those are not fetched from the network.

   HOW AN UPDATE REACHES USERS  (to publish a new release you only have to do ONE thing)
   1. Change CACHE_VERSION below (for example '1.0.1' -> '1.0.2'). Keep it equal to NF_VERSION in script.js.
   2. Upload all the files together. The browser notices that this file changed (it re-checks it on every
      visit and at least once an hour while the app is open), downloads every shell file again into a NEW
      cache, and only if every file arrived does the new version take over. If anything fails, the old
      version keeps working and nothing is half-installed.
   3. The page shows an "Update" button; tapping it saves the working copy and reloads into the new version.
   If you forget step 1 the browser will not see a change and users stay on the old files: always bump it.

   PATHS: every URL below is relative to this file, so NodeFlow works at any address (a domain root or a
   sub-folder such as https://example.org/nodeflow/) without editing anything.
   ============================================================================================================= */

const CACHE_PREFIX = 'nodeflow-v';                      // only caches starting with this are ever deleted
const CACHE_VERSION = '1.0.1';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION.replace(/\./g, '-');   // e.g. nodeflow-v1-0-1

// The application shell: every file the IDE needs in order to start. Paths are relative to this file.
const SHELL = [
  'index.html',
  'style.css',
  'script.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
];

const scopeUrl = () => new URL(self.registration.scope);
const shellUrl = (rel) => new URL(rel, scopeUrl()).href;

// Install: download the whole shell into a new cache. All or nothing.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      await Promise.all(SHELL.map(async (rel) => {
        const url = shellUrl(rel);
        const response = await fetch(new Request(url, { cache: 'reload' }));   // 'reload': never accept a stale HTTP-cached copy
        if (!response || !response.ok) throw new Error('Could not fetch ' + rel + ' (' + (response && response.status) + ')');
        await cache.put(url, response);
      }));
    } catch (error) {
      await caches.delete(CACHE_NAME);   // an incomplete cache must never be used; the previous version stays in charge
      throw error;
    }
    await self.skipWaiting();            // safe: the page makes no further requests for its own files after it has loaded
  })());
});

// Activate: remove the caches of OLD NodeFlow versions (and only those), then take over open pages.
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

// Which cached shell file (if any) answers this request? Query strings are ignored; the folder itself means index.html.
function shellKey(url) {
  const scope = scopeUrl();
  if (url.origin !== scope.origin || url.pathname.indexOf(scope.pathname) !== 0) return null;
  const rel = url.pathname.slice(scope.pathname.length);
  if (rel === '' || rel === 'index.html') return shellUrl('index.html');
  return SHELL.indexOf(rel) !== -1 ? shellUrl(rel) : null;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;                    // never interfere with anything but plain page loads
  const key = shellKey(new URL(request.url));
  if (!key) return;                                        // not a NodeFlow file: the network handles it, untouched
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(key);
    if (hit) return hit;                                   // consistent set: every file comes from the same version
    try {
      return await fetch(request);                         // not cached (should not happen): ask the network
    } catch (error) {
      if (request.mode === 'navigate') {
        const shell = await cache.match(shellUrl('index.html'));
        if (shell) return shell;
      }
      return Response.error();                             // offline and nothing to serve: a normal network failure
    }
  })());
});
