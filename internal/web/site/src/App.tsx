import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  addNote,
  DuplicateError,
  editNote,
  listNotes,
  me,
  signOut,
  signOutOthers,
  SignedOutError,
  TooLongError,
  type Note,
  type Person,
} from './api.ts'
import { Jars } from './Jars.tsx'
import { browserLanguage, messages, type Messages } from './messages.ts'

type View = { at: 'loading' | 'signed-out' | 'unreachable' } | { at: 'signed-in'; person: Person; notes: Note[] }

type Notice = { role: 'alert' | 'status'; text: string }

function signInNotice(text: Messages): Notice | null {
  const outcome = new URLSearchParams(location.search).get('sign-in')
  return outcome === 'refused' || outcome === 'failed' ? { role: 'alert', text: text[outcome] } : null
}

function keep(notes: Note[], saved: Note): Note[] {
  return notes.some(({ id }) => id === saved.id) ? notes.map((note) => (note.id === saved.id ? saved : note)) : [saved, ...notes]
}

function explain(text: Messages, error: unknown): string {
  if (error instanceof DuplicateError) return text.duplicate(error.author)
  return error instanceof TooLongError ? text.tooLong : text.unreachable
}

async function readShared(saves: RefObject<number>): Promise<[Person, Note[]]> {
  const savesBefore = saves.current
  const answer = await Promise.all([me(), listNotes()])
  return saves.current === savesBefore ? answer : readShared(saves)
}

export function App() {
  const [language] = useState(browserLanguage)
  const text = messages[language]
  const [view, setView] = useState<View>({ at: 'loading' })
  const [notice, setNotice] = useState(() => signInNotice(text))
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const saves = useRef(0)

  const load = useCallback(
    () =>
      readShared(saves).then(
        ([person, notes]) => setView({ at: 'signed-in', person, notes }),
        (error: unknown) =>
          setView((current) => {
            if (error instanceof SignedOutError) return { at: 'signed-out' }
            return current.at === 'signed-in' ? current : { at: 'unreachable' }
          }),
      ),
    [],
  )

  useEffect(() => {
    document.documentElement.lang = language
    history.replaceState(null, '', location.pathname)
    void load()
    const refresh = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [language, load])

  async function run<Result>(action: () => Promise<Result>, done: (result: Result) => void) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setNotice(null)
    try {
      done(await action())
    } catch (error) {
      if (error instanceof SignedOutError) setView({ at: 'signed-out' })
      else setNotice({ role: 'alert', text: explain(text, error) })
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  function store(saved: Note) {
    saves.current += 1
    setView((current) => (current.at === 'signed-in' ? { ...current, notes: keep(current.notes, saved) } : current))
  }

  const shownNotice = notice && (
    <p className="notice" role={notice.role}>
      {notice.text}
    </p>
  )

  if (view.at === 'signed-in') {
    return (
      <Jars
        text={text}
        language={language}
        notes={view.notes}
        notice={shownNotice}
        busy={busy}
        clearNotice={() => setNotice(null)}
        onAdd={(note, done) =>
          run(
            () => addNote(note),
            (saved) => {
              store(saved)
              setNotice({ role: 'status', text: text.saved(text.jars[note.jar]) })
              done()
            },
          )
        }
        onEdit={(id, change, done) =>
          run(
            () => editNote(id, change),
            (saved) => {
              store(saved)
              done()
            },
          )
        }
        account={
          <>
            <h1>{text.hello(view.person.name)}</h1>
            <button type="button" className="plain" onClick={() => run(signOut, () => setView({ at: 'signed-out' }))}>
              {text.signOut}
            </button>
            <button type="button" className="plain" onClick={() => run(signOutOthers, () => setNotice({ role: 'status', text: text.othersSignedOut }))}>
              {text.signOutOthers}
            </button>
          </>
        }
      />
    )
  }

  return (
    <main className="cover">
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
      {view.at === 'unreachable' && (
        <>
          <h1>Crinkle</h1>
          <p>{text.unreachable}</p>
          <button type="button" className="plain" onClick={load}>
            {text.retry}
          </button>
        </>
      )}
      {shownNotice}
    </main>
  )
}
