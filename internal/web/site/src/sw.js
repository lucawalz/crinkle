const VERSION = FILES.join()
const SHELL = '/'
const ASSETS = '/assets/'
const PRIVATE = /^\/(api|auth)\//
const SLOW_NETWORK_MS = 3000
const ANY_VARIANT = { ignoreVary: true }

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(FILES)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== VERSION).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const { origin, pathname } = new URL(request.url)
  if (request.method !== 'GET' || origin !== self.location.origin || PRIVATE.test(pathname)) return
  if (request.mode === 'navigate') event.respondWith(openShell(request))
  else if (pathname.startsWith(ASSETS) || FILES.includes(pathname)) event.respondWith(stored(request))
})

async function stored(request) {
  return (await caches.match(request, ANY_VARIANT)) ?? fetch(request)
}

async function openShell(request) {
  const shell = await caches.match(SHELL, ANY_VARIANT)
  if (!shell) return fetch(request)
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_NETWORK_MS, shell))
  return Promise.race([fetch(request).then((fresh) => (fresh.ok ? fresh : shell), () => shell), slow])
}
