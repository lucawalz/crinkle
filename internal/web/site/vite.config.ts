import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const localServer = 'http://127.0.0.1:8080'

export default defineConfig({
  plugins: [react()],
  build: { assetsInlineLimit: 0 },
  server: { proxy: { '/api': localServer, '/auth': localServer } },
})
