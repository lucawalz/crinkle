import { registerSW } from 'virtual:pwa-register'
import { unsentPhotos } from './uploads.ts'

const OLD_CACHE = '/,'
const OCCUPIED = 'main.screen:not(.shelf), main[inert], .bar.out'
export const CHECK_AFTER_MS = 60 * 60 * 1000

const isOccupied = () => unsentPhotos.size > 0 || document.querySelector(OCCUPIED) !== null

export function keepUpToDate() {
  let touched = false
  let ready = false
  const touch = () => {
    touched = true
  }
  addEventListener('pointerdown', touch)
  addEventListener('keydown', touch)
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
      if (!touched && !isOccupied()) return location.reload()
      ready = true
      addEventListener('vite:preloadError', () => location.reload())
    },
  })
}
