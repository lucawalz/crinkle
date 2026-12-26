import { useCallback, useEffect, useState } from 'react'
import { me, signOut, signOutOthers, SignedOutError, type Person } from './api.ts'
import { browserLanguage, messagesFor, type Messages } from './messages.ts'

type View = { at: 'loading' | 'signed-out' | 'unreachable' } | { at: 'signed-in'; person: Person }

type Notice = { role: 'alert' | 'status'; text: string }

function signInNotice(text: Messages): Notice | null {
  const outcome = new URLSearchParams(location.search).get('sign-in')
  return outcome === 'refused' || outcome === 'failed' ? { role: 'alert', text: text[outcome] } : null
}

export function App() {
  const [language] = useState(browserLanguage)
  const text = messagesFor(language)
  const [view, setView] = useState<View>({ at: 'loading' })
  const [notice, setNotice] = useState(() => signInNotice(text))

  const load = useCallback(
    () =>
      me().then(
        (person) => setView({ at: 'signed-in', person }),
        (error: unknown) => setView({ at: error instanceof SignedOutError ? 'signed-out' : 'unreachable' }),
      ),
    [],
  )

  useEffect(() => {
    document.documentElement.lang = language
    history.replaceState(null, '', location.pathname)
    void load()
  }, [language, load])

  async function run(action: () => Promise<void>, done: () => void) {
    setNotice(null)
    try {
      await action()
      done()
    } catch (error) {
      if (error instanceof SignedOutError) setView({ at: 'signed-out' })
      else setNotice({ role: 'alert', text: text.unreachable })
    }
  }

  return (
    <main>
      {view.at !== 'loading' && <img src="/icon.svg" alt="" width="240" height="240" />}
      {view.at === 'signed-out' && (
        <>
          <h1>Crinkle</h1>
          <p>{text.tagline}</p>
          <a className="primary" href="/auth/sign-in">
            {text.signIn}
          </a>
        </>
      )}
      {view.at === 'signed-in' && (
        <>
          <h1>{text.hello(view.person.name)}</h1>
          <button type="button" onClick={() => run(signOut, () => setView({ at: 'signed-out' }))}>
            {text.signOut}
          </button>
          <button type="button" onClick={() => run(signOutOthers, () => setNotice({ role: 'status', text: text.othersSignedOut }))}>
            {text.signOutOthers}
          </button>
        </>
      )}
      {view.at === 'unreachable' && (
        <>
          <h1>Crinkle</h1>
          <p>{text.unreachable}</p>
          <button type="button" onClick={load}>
            {text.retry}
          </button>
        </>
      )}
      {notice && <p role={notice.role}>{notice.text}</p>}
    </main>
  )
}
