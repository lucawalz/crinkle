import '@fontsource/gabarito/latin-900.css'
import '@fontsource/gabarito/latin-ext-900.css'
import 'react-loading-skeleton/dist/skeleton.css'
import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { keepUpToDate } from './update.ts'

if (import.meta.env.PROD) keepUpToDate()

const root = document.getElementById('root')!
const starting = root.innerHTML

createRoot(root).render(
  <StrictMode>
    <App starting={starting} />
  </StrictMode>,
)
