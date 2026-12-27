import '@fontsource/gabarito/latin-900.css'
import '@fontsource/gabarito/latin-ext-900.css'
import 'react-loading-skeleton/dist/skeleton.css'
import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
