import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  addNote,
  addPhoto,
  ChangedError,
  deletePhoto,
  drawNote,
  DuplicateError,
  editNote,
  inLanguage,
  listNotes,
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
import { asNote, forgetDrafts, forgetPerson, keepWaiting, knownPerson, markRefused, rememberPerson, stopWaiting, waitingNotes } from './waiting.ts'
import { markNewsSeen, unseenNews } from './news.ts'
import { WhatsNew } from './WhatsNew.tsx'

type View = { at: 'loading' | 'signed-out' | 'unreachable' } | { at: 'signed-in'; person: Person; notes: Note[]; loaded: boolean; unreachable?: boolean }

export const RETRY_AFTER_MS = 30_000

type Notice = { role: 'alert' | 'status'; text: string }

function signInNotice(text: Messages): Notice | null {
  const outcome = new URLSearchParams(location.search).get('sign-in')
  return outcome === 'refused' || outcome === 'failed' ? { role: 'alert', text: text[outcome] } : null
}

function keep(notes: Note[], saved: Note): Note[] {
  return notes.some(({ id }) => id === saved.id) ? notes.map((note) => (note.id === saved.id ? saved : note)) : [saved, ...notes]
}

function explain(text: Messages, error: unknown): string {
  const refused = refusalOf(error)
  if (refused) return explainRefusal(refused, text)
  if (error instanceof NoteOpenError) return text.noteOpen
  if (error instanceof NothingStreamsError) return text.nothingStreams
  return error instanceof ChangedError ? text.changed : text.unreachable
}

function refusalOf(error: unknown): Refusal | undefined {
  if (error instanceof DuplicateError) return { duplicateOf: error.author }
  return error instanceof TooLongError ? 'too long' : undefined
}

function openingView(): View {
  const person = knownPerson()
  return person ? { at: 'signed-in', person, notes: [], loaded: false } : { at: 'loading' }
}

async function readShared(saves: RefObject<number>): Promise<[Person, Note[]]> {
  const savesBefore = saves.current
  const answer = await Promise.all([me(), listNotes()])
  return saves.current === savesBefore ? answer : readShared(saves)
}

export function App() {
  const [language] = useState(browserLanguage)
  const text = messages[language]
  const [unseen, setUnseen] = useState(unseenNews)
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
      const unsent = waitingNotes().filter((each) => each.person.id === person.id && !each.refused)
      try {
        for (const { note, createdAt } of unsent.reverse()) {
          if (!waitingNotes().some((each) => each.note.id === note.id)) continue
          try {
            store(await addNote({ ...note, createdAt }))
            stopWaiting(note.id)
          } catch (error) {
            if (error instanceof SignedOutError) {
              setView({ at: 'signed-out' })
              return
            }
            const refused = refusalOf(error)
            if (!refused) continue
            markRefused(note.id, refused)
            setNotice({ role: 'alert', text: text.refusedLater(note.title, explainRefusal(refused, text)) })
          }
        }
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
          if (!drawing.current) setView({ at: 'signed-in', person, notes, loaded: true })
          void sendWaiting(person)
        },
        (error: unknown) =>
          setView((current) => {
            if (error instanceof SignedOutError) return { at: 'signed-out' }
            return current.at === 'signed-in' ? { ...current, unreachable: true } : { at: 'unreachable' }
          }),
      ),
    [sendWaiting],
  )

  useEffect(() => {
    if (view.at === 'signed-in') rememberPerson(view.person)
    else if (view.at === 'signed-out') forgetPerson()
  }, [view])

  useEffect(() => {
    if (view.at === 'signed-in' && !unseen.length) markNewsSeen()
  }, [view.at, unseen])

  const incomplete = view.at === 'signed-in' && (!view.loaded || waiting.some(({ person, refused }) => person.id === view.person.id && !refused))

  useEffect(() => {
    if (!incomplete) return
    const retry = setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, RETRY_AFTER_MS)
    return () => clearInterval(retry)
  }, [incomplete, load])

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
    if (error instanceof SignedOutError) setView({ at: 'signed-out' })
    else setNotice({ role: 'alert', text: explanation })
    if (error instanceof ChangedError) void load()
  }

  async function draw(jar: Jar, streamingOnly: boolean, folded?: Note, author?: string): Promise<Note | undefined> {
    setNotice(null)
    drawing.current = true
    try {
      return folded ?? inLanguage(await drawNote(jar.id, streamingOnly, author), language)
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
    const kept = keepWaiting({ person, createdAt: new Date().toISOString(), note })
    try {
      const saved = await addNote(note)
      stopWaiting(note.id)
      return saved
    } catch (error) {
      const refused = refusalOf(error)
      if (refused) stopWaiting(note.id)
      if (kept && error instanceof SignedOutError) forgetDrafts()
      if (!kept || refused || error instanceof SignedOutError) throw error
    }
  }

  function endSession() {
    saves.current += 1
    forgetDrafts()
    setView({ at: 'signed-out' })
  }

  function markUnfolded(opened: Note) {
    store({ ...opened, folded: false })
    unfoldNote(opened.id).then(store, (error: unknown) => {
      if (error instanceof ChangedError || error instanceof SignedOutError) fail(error, text.changed)
    })
  }

  async function upload(note: string, photo: string, image: Blob) {
    try {
      store(await addPhoto(note, photo, image))
    } catch (error) {
      if (error instanceof SignedOutError || error instanceof ChangedError) fail(error, text.changed)
      throw error
    }
  }

  const shownNotice = notice && (
    <p className="notice" role={notice.role}>
      {notice.text}
    </p>
  )

  if (view.at === 'signed-in') {
    const ownWaiting = waiting.filter(({ person, note }) => person.id === view.person.id && !view.notes.some(({ id }) => id === note.id)).map(asNote)
    return (
      <>
        {unseen.length > 0 && <WhatsNew text={text} language={language} versions={unseen} onClose={() => setUnseen([])} />}
        <Jars
          text={text}
          language={language}
          loaded={view.loaded}
          offline={!view.loaded && view.unreachable}
          onRetry={load}
          notes={[...ownWaiting, ...view.notes.map((note) => inLanguage(note, language))]}
          notice={shownNotice}
          busy={busy}
          me={view.person.name}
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
          onUpload={upload}
          onDeletePhoto={(note, photo, done) =>
            run(
              () => deletePhoto(note, photo),
              (saved) => {
                store(saved)
                done()
              },
            )
          }
          account={
            <>
              <h1>{text.hello(view.person.name)}</h1>
              <button type="button" className="plain" onClick={() => run(signOut, endSession)}>
                {text.signOut}
              </button>
              <button type="button" className="plain" onClick={() => run(signOutOthers, () => setNotice({ role: 'status', text: text.othersSignedOut }))}>
                {text.signOutOthers}
              </button>
            </>
          }
        />
      </>
    )
  }

  return (
    <main className="welcome">
      {view.at !== 'loading' && <img src="/icon-512.png" alt="" width="160" height="160" />}
      {view.at === 'signed-out' && (
        <>
          <h1>Crinkle</h1>
          <p>{text.tagline}</p>
          <a className="primary" href="/auth/sign-in">
            {text.signIn}
          </a>
          {waitingNotes().some(({ refused }) => !refused) && <p role="status">{text.keptUntilSignIn}</p>}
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
