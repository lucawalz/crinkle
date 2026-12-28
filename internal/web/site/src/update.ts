import { registerSW } from 'virtual:pwa-register'

const OLD_CACHE = '/,'

export function keepUpToDate() {
  let touched = false
  const touch = () => {
    touched = true
  }
  addEventListener('pointerdown', touch, { once: true })
  addEventListener('keydown', touch, { once: true })
  registerSW({
    immediate: true,
    onRegisteredSW: (_, registration) =>
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') registration?.update().catch(() => {})
      }),
    onNeedReload: async () => {
      const old = (await caches.keys()).filter((name) => name.startsWith(OLD_CACHE))
      await Promise.all(old.map((name) => caches.delete(name)))
      if (old.length) return
      if (touched) addEventListener('vite:preloadError', () => location.reload())
      else location.reload()
    },
  })
}
