import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { browserLanguage, messages } from './messages.ts'
import { endStart } from './start.ts'
import { keepUpToDate } from './update.ts'

if (import.meta.env.PROD) keepUpToDate()

class Fallback extends Component<{ children: ReactNode }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    void endStart()
  }

  render() {
    if (!this.state.failed) return this.props.children
    const text = messages[browserLanguage()]
    return (
      <main className="welcome">
        <p role="alert">{text.crashed}</p>
        <button type="button" className="plain" onClick={() => location.reload()}>
          {text.reload}
        </button>
      </main>
    )
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Fallback>
      <App />
    </Fallback>
  </StrictMode>,
)
