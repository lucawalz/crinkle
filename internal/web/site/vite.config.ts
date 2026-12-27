import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const localServer = 'http://127.0.0.1:8080'
const MAP_FILES = 'assets/map'

function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = ['/', '/favicon.ico', '/icon-192.png', ...Object.keys(bundle).filter((name) => name.startsWith('assets/') && !name.startsWith(MAP_FILES)).map((name) => `/${name}`)]
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const FILES = ${JSON.stringify(files)}\n${readFileSync('src/sw.js', 'utf8')}` })
    },
  }
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: { assetsInlineLimit: 0 },
  server: { proxy: { '/api': localServer, '/auth': localServer } },
})
