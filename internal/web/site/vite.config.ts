import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const localServer = 'http://127.0.0.1:8080'
const MAP_FILES = ['assets/map*']

const offline = VitePWA({
  registerType: 'autoUpdate',
  injectRegister: false,
  manifest: false,
  workbox: {
    globPatterns: ['index.html', 'favicon.ico', 'icon-192.png', 'ball.webp', 'otter.svg', 'assets/*'],
    globIgnores: MAP_FILES,
    navigateFallbackDenylist: [/^\/(api|auth)\//, /^\/healthz$/],
    skipWaiting: true,
    clientsClaim: true,
    inlineWorkboxRuntime: true,
    sourcemap: false,
  },
})

export default defineConfig({
  plugins: [react(), offline],
  build: { assetsInlineLimit: 0 },
  server: { proxy: { '/api': localServer, '/auth': localServer } },
})
