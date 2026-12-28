import { expect, test, vi } from 'vitest'
import { keepUpToDate } from './update.ts'

const register = vi.hoisted(() => vi.fn())
vi.mock('virtual:pwa-register', () => ({ registerSW: register }))

const open = (cached: string[]) => {
  const reload = vi.fn()
  const remove = vi.fn(async () => true)
  vi.stubGlobal('caches', { keys: async () => cached, delete: remove })
  vi.stubGlobal('location', { reload })
  keepUpToDate()
  const updated: () => Promise<void> = register.mock.lastCall![0].onNeedReload
  return { reload, remove, updated }
}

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
