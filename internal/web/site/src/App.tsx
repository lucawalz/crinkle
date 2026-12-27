import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  addNote,
  ChangedError,
  drawNote,
  DuplicateError,
  editNote,
  listNotes,
  NoRedrawError,
  NoteOpenError,
  NothingStreamsError,
  me,
  settleNote,
  signOut,
  signOutOthers,
  SignedOutError,
  TooLongError,
  unfoldNote,
  type Note,
  type Person,
} from './api.ts'
import { Jars } from './Jars.tsx'
import type { Jar } from './jars.ts'
import { browserLanguage, messages, type Messages } from './messages.ts'

type View = { at: 'loading' | 'signed-out' | 'unreachable' } | { at: 'signed-in'; person: Person; notes: Note[] }

type Notice = { role: 'alert' | 'status'; text: string }

function signInNotice(text: Messages): Notice | null {
  const outcome = new URLSearchParams(location.search).get('sign-in')
  return outcome === 'refused' || outcome === 'failed' ? { role: 'alert', text: text[outcome] } : null
}

function keep(notes: Note[], saved: Note): Note[] {
  const others = saved.resting ? notes.map((note) => (note.jar === saved.jar ? { ...note, resting: false } : note)) : notes
  return others.some(({ id }) => id === saved.id) ? others.map((note) => (note.id === saved.id ? saved : note)) : [saved, ...others]
}

function explain(text: Messages, error: unknown): string {
  if (error instanceof DuplicateError) return text.duplicate(error.author)
  if (error instanceof NoteOpenError) return text.noteOpen
  if (error instanceof NoRedrawError) return text.noRedraw
  if (error instanceof NothingStreamsError) return text.nothingStreams
  if (error instanceof ChangedError) return text.changed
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
  const drawing = useRef(false)

  const load = useCallback(
    () =>
      readShared(saves).then(
        ([person, notes]) => {
          if (!drawing.current) setView({ at: 'signed-in', person, notes })
        },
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
      fail(error, explain(text, error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  function fail(error: unknown, explanation: string) {
    if (error instanceof SignedOutError) setView({ at: 'signed-out' })
    else setNotice({ role: 'alert', text: explanation })
    if (error instanceof ChangedError) void load()
  }

  async function draw(jar: Jar, streamingOnly: boolean, folded?: Note): Promise<Note | undefined> {
    setNotice(null)
    drawing.current = true
    try {
      return folded ?? (await drawNote(jar.id, streamingOnly))
    } catch (error) {
      drawing.current = false
      const refused = [ChangedError, NoRedrawError, NothingStreamsError].some((refusal) => error instanceof refusal)
      fail(error, refused ? explain(text, error) : text.drawOffline)
    }
  }

  function endDraw() {
    drawing.current = false
    void load()
  }

  function store(saved: Note) {
    saves.current += 1
    setView((current) => (current.at === 'signed-in' ? { ...current, notes: keep(current.notes, saved) } : current))
  }

  function markUnfolded(opened: Note) {
    store({ ...opened, folded: false })
    unfoldNote(opened.id).then(store, (error: unknown) => {
      if (error instanceof ChangedError || error instanceof SignedOutError) fail(error, text.changed)
    })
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
        onDraw={draw}
        onDrawEnd={endDraw}
        onOpened={markUnfolded}
        onSettle={(note, next, done) =>
          run(
            () => settleNote(note, next),
            (saved) => {
              store(saved)
              setNotice({ role: 'status', text: text.settled[next] })
              done()
            },
          )
        }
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
