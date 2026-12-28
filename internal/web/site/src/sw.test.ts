import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'

type FetchEvent = { request: { url: string; method: string; mode: string }; respondWith: (answer: Promise<Response>) => void }

const origin = 'https://crinkle.example'
const SLOW_NETWORK_MS = 3000
const files = ['/', '/icon-192.png', '/assets/app.js']

function worker(network: () => Promise<Response>) {
  const listeners: Record<string, (event: FetchEvent) => void> = {}
  const caches = { match: async (request: string | { url: string }, options?: CacheQueryOptions) => (options?.ignoreVary && files.includes(typeof request === 'string' ? request : new URL(request.url).pathname) ? new Response('stored') : undefined) }
  const self = { location: { origin }, addEventListener: (name: string, listener: (event: FetchEvent) => void) => (listeners[name] = listener) }
  new Function('self', 'caches', 'fetch', `const FILES = ${JSON.stringify(files)}\n${readFileSync('src/sw.js', 'utf8')}`)(self, caches, network)
  return async (path: string, mode = 'cors', method = 'GET') => {
    let answer: Promise<Response> | undefined
    listeners.fetch({ request: { url: new URL(path, origin).href, method, mode }, respondWith: (given) => (answer = given) })
    return answer && (await answer).text()
  }
}

const online = () => Promise.resolve(new Response('fresh'))
const offline = () => Promise.reject(new TypeError('Load failed'))

test('sign-in, data and other hosts are never intercepted', async () => {
  const ask = worker(offline)
  for (const path of ['/auth/sign-in', '/auth/callback?code=1']) expect(await ask(path, 'navigate')).toBeUndefined()
  for (const path of ['/api/notes', '/healthz', 'https://image.tmdb.org/t/p/w185/moon.jpg']) expect(await ask(path)).toBeUndefined()
  expect(await ask('/', 'navigate', 'POST')).toBeUndefined()
})

test('the app opens from the phone without a connection and from the server with one', async () => {
  expect(await worker(offline)('/', 'navigate')).toBe('stored')
  expect(await worker(offline)('/assets/app.js')).toBe('stored')
  expect(await worker(online)('/', 'navigate')).toBe('fresh')
  expect(await worker(online)('/assets/new.js')).toBe('fresh')
})

test('a failing server or a hanging connection does not keep the app from opening', async () => {
  expect(await worker(async () => new Response('bad gateway', { status: 502 }))('/', 'navigate')).toBe('stored')
  vi.useFakeTimers()
  const opened = worker(() => new Promise(() => {}))('/', 'navigate')
  await vi.advanceTimersByTimeAsync(SLOW_NETWORK_MS)
  expect(await opened).toBe('stored')
  vi.useRealTimers()
})
