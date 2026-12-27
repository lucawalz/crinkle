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
  RefusedError,
  me,
  settleNote,
  signOut,
  signOutOthers,
  SignedOutError,
  TooLongError,
  unfoldNote,
  type NewNote,
  type Note,
  type Person,
  type Refusal,
} from './api.ts'
import { Jars } from './Jars.tsx'
import type { Jar } from './jars.ts'
import { browserLanguage, explainRefusal, messages, type Messages } from './messages.ts'
import { asNote, forgetSeen, keepWaiting, lastSeen, rememberSeen, stopWaiting, waitingNotes } from './waiting.ts'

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

function refusalOf(error: unknown): Refusal | undefined {
  if (error instanceof DuplicateError) return { duplicateOf: error.author }
  return error instanceof TooLongError ? 'too long' : undefined
}

function openingView(): View {
  const seen = lastSeen()
  return seen ? { at: 'signed-in', ...seen } : { at: 'loading' }
}

async function readShared(saves: RefObject<number>): Promise<[Person, Note[]]> {
  const savesBefore = saves.current
  const answer = await Promise.all([me(), listNotes()])
  return saves.current === savesBefore ? answer : readShared(saves)
}

export function App() {
  const [language] = useState(browserLanguage)
  const text = messages[language]
  const [view, setView] = useState(openingView)
  const [waiting, setWaiting] = useState(waitingNotes)
  const [notice, setNotice] = useState(() => signInNotice(text))
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const saves = useRef(0)
  const drawing = useRef(false)
  const sending = useRef(false)

  const store = useCallback((saved: Note) => {
    saves.current += 1
    setView((current) => (current.at === 'signed-in' ? { ...current, notes: keep(current.notes, saved) } : current))
  }, [])

  const sendWaiting = useCallback(
    async (person: Person) => {
      if (sending.current) return
      sending.current = true
      const unsent = waitingNotes().filter((each) => each.person === person.id && !each.refused)
      try {
        for (const each of unsent.reverse()) {
          try {
            store(await addNote(each.note))
            stopWaiting(each.note.id)
          } catch (error) {
            const refused = refusalOf(error)
            if (!refused) throw error
            keepWaiting({ ...each, refused })
            setNotice({ role: 'alert', text: text.refusedLater(each.note.title, explainRefusal(refused, text)) })
          }
        }
      } catch (error) {
        if (error instanceof SignedOutError) setView({ at: 'signed-out' })
      } finally {
        sending.current = false
        setWaiting(waitingNotes())
      }
    },
    [store, text],
  )

  const load = useCallback(
    () =>
      readShared(saves).then(
        ([person, notes]) => {
          if (!drawing.current) setView({ at: 'signed-in', person, notes })
          void sendWaiting(person)
        },
        (error: unknown) =>
          setView((current) => {
            if (error instanceof SignedOutError) return { at: 'signed-out' }
            return current.at === 'signed-in' ? current : { at: 'unreachable' }
          }),
      ),
    [sendWaiting],
  )

  useEffect(() => {
    if (view.at === 'signed-in') rememberSeen({ person: view.person, notes: view.notes })
    else if (view.at === 'signed-out') forgetSeen()
  }, [view])

  useEffect(() => {
    document.documentElement.lang = language
    history.replaceState(null, '', location.pathname)
    void load()
    const refresh = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', refresh)
    addEventListener('online', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      removeEventListener('online', refresh)
    }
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
    if (error instanceof SignedOutError) {
      setView({ at: 'signed-out' })
      if (waitingNotes().some(({ refused }) => !refused)) setNotice({ role: 'status', text: text.keptUntilSignIn })
    } else setNotice({ role: 'alert', text: explanation })
    if (error instanceof ChangedError) void load()
  }

  async function draw(jar: Jar, streamingOnly: boolean, folded?: Note): Promise<Note | undefined> {
    setNotice(null)
    drawing.current = true
    try {
      return folded ?? (await drawNote(jar.id, streamingOnly))
    } catch (error) {
      drawing.current = false
      fail(error, error instanceof RefusedError ? explain(text, error) : text.drawOffline)
    }
  }

  function endDraw() {
    drawing.current = false
    void load()
  }

  async function add(person: Person, note: NewNote): Promise<Note | undefined> {
    const kept = keepWaiting({ person: person.id, author: person.name, createdAt: new Date().toISOString(), note })
    try {
      const saved = await addNote(note)
      stopWaiting(note.id)
      return saved
    } catch (error) {
      if (refusalOf(error)) stopWaiting(note.id)
      if (!kept || refusalOf(error) || error instanceof SignedOutError) throw error
    }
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
    const unsent = waiting.filter(({ person, note }) => person === view.person.id && !view.notes.some(({ id }) => id === note.id)).map(asNote)
    return (
      <Jars
        text={text}
        language={language}
        notes={[...unsent, ...view.notes]}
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
            () => add(view.person, note),
            (saved) => {
              if (saved) store(saved)
              setWaiting(waitingNotes())
              setNotice({ role: 'status', text: saved ? text.saved(text.jars[note.jar]) : text.keptOnPhone })
              done()
            },
          )
        }
        onDiscard={(id) => {
          stopWaiting(id)
          setWaiting(waitingNotes())
        }}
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
