import { afterEach, expect, test, vi } from 'vitest'
import { CHECK_AFTER_MS, keepUpToDate } from './update.ts'
import { unsentPhotos } from './uploads.ts'

const register = vi.hoisted(() => vi.fn())
vi.mock('virtual:pwa-register', () => ({ registerSW: register }))

const listeners: Parameters<typeof document.addEventListener>[] = []

const open = (cached: string[]) => {
  const reload = vi.fn()
  const remove = vi.fn(async () => true)
  vi.stubGlobal('caches', { keys: async () => cached, delete: remove })
  vi.stubGlobal('location', { reload })
  const listen = vi.spyOn(document, 'addEventListener')
  keepUpToDate()
  const { onNeedReload, onRegisteredSW } = register.mock.lastCall![0]
  const check = vi.fn(async () => {})
  onRegisteredSW('', { update: check })
  listeners.push(...listen.mock.calls)
  const updated: () => Promise<void> = onNeedReload
  return { reload, remove, updated, check }
}

function turn(state: 'hidden' | 'visible') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

afterEach(() => {
  for (const [type, listener] of listeners.splice(0)) document.removeEventListener(type, listener)
  document.body.innerHTML = ''
  unsentPhotos.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('a new version loads by itself only while nobody has touched the app', async () => {
  const untouched = open(['workbox-precache'])
  await untouched.updated()
  expect(untouched.reload).toHaveBeenCalledOnce()

  const touched = open(['workbox-precache'])
  dispatchEvent(new Event('pointerdown'))
  await touched.updated()
  expect(touched.reload).not.toHaveBeenCalled()
  dispatchEvent(new Event('vite:preloadError'))
  expect(touched.reload).toHaveBeenCalledOnce()
})

test('files stored by the first offline version are removed', async () => {
  const { reload, remove, updated } = open(['/,/favicon.ico', 'workbox-precache'])
  await updated()
  expect(remove.mock.calls).toEqual([['/,/favicon.ico']])
  expect(reload).not.toHaveBeenCalled()
})

test('a waiting version loads on coming back to the shelf, but not over a form or unsent photos', async () => {
  const { reload, updated } = open([])
  document.body.innerHTML = '<main class="screen shelf"></main>'
  dispatchEvent(new Event('pointerdown'))
  await updated()
  document.body.innerHTML = '<main class="screen blank"></main>'
  turn('hidden')
  turn('visible')
  document.body.innerHTML = '<main class="screen shelf"></main>'
  unsentPhotos.add('moon')
  turn('hidden')
  turn('visible')
  expect(reload).not.toHaveBeenCalled()
  unsentPhotos.clear()
  turn('hidden')
  expect(reload).not.toHaveBeenCalled()
  turn('visible')
  expect(reload).toHaveBeenCalledOnce()
})

test('an untouched form is not reloaded, and an open app looks for a new version every hour', async () => {
  vi.useFakeTimers()
  const { reload, updated, check } = open([])
  document.body.innerHTML = '<main class="screen blank"></main>'
  await updated()
  expect(reload).not.toHaveBeenCalled()
  vi.advanceTimersByTime(CHECK_AFTER_MS)
  expect(check).toHaveBeenCalledOnce()
})

test('a new version loads during the start even after a tap, but never over an open note', async () => {
  const starting = open([])
  document.body.innerHTML = '<div id="start"></div>'
  dispatchEvent(new Event('pointerdown'))
  await starting.updated()
  expect(starting.reload).toHaveBeenCalledOnce()

  const reading = open([])
  document.body.innerHTML = '<main class="screen shelf"></main><dialog open></dialog>'
  await reading.updated()
  expect(reading.reload).not.toHaveBeenCalled()
})
