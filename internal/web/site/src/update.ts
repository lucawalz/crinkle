import { registerSW } from 'virtual:pwa-register'
import { holdStart } from './start.ts'
import { unsentPhotos } from './uploads.ts'

const OLD_CACHE = '/,'
const OCCUPIED = 'main.screen:not(.shelf), main[inert], .bar.out, dialog[open]'
export const CHECK_AFTER_MS = 60 * 60 * 1000
const CHECK_AT_MOST_MS = 1500
const INSTALL_AT_MOST_MS = 8000

const isStarting = () => document.querySelector('#start:not([data-ending])') !== null
const after = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

async function newestVersion() {
  const checked = navigator.serviceWorker.ready.then(async (registration) => {
    await registration.update()
    return Boolean(registration.installing ?? registration.waiting)
  })
  const isComing = await Promise.race([checked.catch(() => false), after(CHECK_AT_MOST_MS)])
  if (!isComing) return
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (isStarting()) location.reload()
  })
  await after(INSTALL_AT_MOST_MS)
}

const isOccupied = () => unsentPhotos.size > 0 || document.querySelector(OCCUPIED) !== null

export function keepUpToDate() {
  let touched = false
  let ready = false
  const touch = () => {
    touched = true
  }
  addEventListener('pointerdown', touch)
  addEventListener('keydown', touch)
  if (navigator.serviceWorker?.controller) holdStart(newestVersion())
  registerSW({
    immediate: true,
    onRegisteredSW: (_, registration) => {
      const check = () => void registration?.update().catch(() => {})
      setInterval(check, CHECK_AFTER_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') touched = false
        else if (ready && !isOccupied()) location.reload()
        else check()
      })
    },
    onNeedReload: async () => {
      const old = (await caches.keys()).filter((name) => name.startsWith(OLD_CACHE))
      await Promise.all(old.map((name) => caches.delete(name)))
      if (old.length) return
      if (isStarting() || (!touched && !isOccupied())) return location.reload()
      ready = true
      addEventListener('vite:preloadError', () => location.reload())
    },
  })
}
