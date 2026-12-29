import { notifyManager, onlineManager, QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  addNote,
  addPhoto,
  addShareScreenshot,
  addShareText,
  createShareKey,
  ChangedError,
  deletePhoto,
  discardShare,
  drawNote,
  DuplicateError,
  editNote,
  fileShare,
  inLanguage,
  listNotes,
  listShares,
  NoteOpenError,
  NothingStreamsError,
  RefusedError,
  me,
  settleNote,
  signOut,
  signOutOthers,
  ServerError,
  SignedOutError,
  TooLongError,
  unfoldNote,
  type NewNote,
  type Note,
  type Person,
  type State,
  type Refusal,
  type WaitingShare,
} from './api.ts'
import { Jars } from './Jars.tsx'
import type { Jar } from './jars.ts'
import { browserLanguage, explainRefusal, messages, type Messages } from './messages.ts'
import { shrink } from './shrink.ts'
import { endStart } from './start.ts'
import { asNote, forgetDrafts, forgetPerson, keepDraft, keepWaiting, knownNotes, knownPerson, markRefused, rememberNotes, rememberPerson, stopWaiting, waitingNotes } from './waiting.ts'
import { markNewsSeen, unseenNews } from './news.ts'
import { WhatsNew } from './WhatsNew.tsx'

type Shared = { person: Person; notes?: Note[] }

const SHARED = ['shared']
const SHARES = ['shares']

notifyManager.setScheduler(queueMicrotask)
onlineManager.setOnline(navigator.onLine)

const SLOW_START_MS = 4000
export const RETRY_AFTER_MS = 10_000
export const REFRESH_AFTER_MS = 60_000
const READING_CHECK_MS = 4000
export const UNDO_MS = 6000

type Notice = { role: 'alert' | 'status'; text: string; undo?: () => void }

function signInNotice(text: Messages): Notice | null {
  const outcome = new URLSearchParams(location.search).get('sign-in')
  return outcome === 'refused' || outcome === 'failed' ? { role: 'alert', text: text[outcome] } : null
}

function keep(notes: Note[], saved: Note): Note[] {
  return notes.some(({ id }) => id === saved.id) ? notes.map((note) => (note.id === saved.id ? saved : note)) : [saved, ...notes]
}

function explain(text: Messages, error: unknown): string {
  const refused = refusalOf(error)
  if (error instanceof DuplicateError && error.title) return text.refusedLater(error.title, text.duplicate(error.author))
  if (refused) return explainRefusal(refused, text)
  if (error instanceof NoteOpenError) return text.noteOpen
  if (error instanceof NothingStreamsError) return text.nothingStreams
  if (error instanceof ServerError) return text.serverError
  return error instanceof ChangedError ? text.changed : text.unreachable
}

function refusalOf(error: unknown): Refusal | undefined {
  if (error instanceof DuplicateError) return { duplicateOf: error.author }
  return error instanceof TooLongError ? 'too long' : undefined
}

function knownShared(): Shared | undefined {
  const person = knownPerson()
  return person && { person, notes: knownNotes() }
}

export function App() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always', refetchOnReconnect: true } } }))
  return (
    <QueryClientProvider client={client}>
      <Crinkle />
    </QueryClientProvider>
  )
}

function Crinkle() {
  const client = useQueryClient()
  const [language] = useState(browserLanguage)
  const text = messages[language]
  const [unseen, setUnseen] = useState(unseenNews)
  const [started, setStarted] = useState(false)
  const [waiting, setWaiting] = useState(waitingNotes)
  const [notice, setNotice] = useState(() => signInNotice(text))
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const saves = useRef(0)
  const drawing = useRef(false)
  const sending = useRef(false)

  const readShared = async (): Promise<Shared | null> => {
    const savesBefore = saves.current
    try {
      const [person, notes] = await Promise.all([me(), listNotes()])
      if (drawing.current) return client.getQueryData<Shared | null>(SHARED) ?? { person, notes }
      return saves.current === savesBefore ? { person, notes } : readShared()
    } catch (error) {
      if (error instanceof SignedOutError) return null
      throw error
    }
  }

  const {
    data: shared,
    error: loadError,
    isFetched,
    refetch,
  } = useQuery({
    queryKey: SHARED,
    queryFn: readShared,
    initialData: knownShared,
    refetchInterval: ({ state: { data, status } }) => {
      const unsent = waiting.some(({ person, refused }) => person.id === data?.person.id && !refused)
      return data ? (!data.notes || status === 'error' || unsent ? RETRY_AFTER_MS : REFRESH_AFTER_MS) : false
    },
  })
  const person = shared?.person

  const { data: shares = [], refetch: refetchShares } = useQuery({
    queryKey: [...SHARES, person?.id],
    queryFn: async () => {
      const before = client.getQueryData<WaitingShare[]>([...SHARES, person?.id])
      const now = await listShares()
      if (before?.some(({ id, reading }) => reading && !now.some((each) => each.id === id))) void refetch()
      return now
    },
    enabled: Boolean(person),
    refetchInterval: ({ state: { data } }) => (data?.some(({ reading }) => reading) ? READING_CHECK_MS : REFRESH_AFTER_MS),
  })

  const settled = shared ? Boolean(shared.notes) || Boolean(loadError) : isFetched
  const known = Boolean(shared)
  useEffect(() => {
    const end = () => void endStart().finally(() => setStarted(true))
    if (settled) return end()
    if (!known) return
    const timer = setTimeout(end, SLOW_START_MS)
    return () => clearTimeout(timer)
  }, [settled, known])

  const leave = useCallback(() => client.setQueryData<Shared | null>(SHARED, null), [client])

  const store = useCallback(
    (saved: Note) => {
      saves.current += 1
      client.setQueryData<Shared | null>(SHARED, (current) => current?.notes ? { ...current, notes: keep(current.notes, saved) } : current)
    },
    [client],
  )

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
              leave()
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
    [leave, store, text],
  )

  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        const loaded = event.type === 'updated' && event.action.type === 'success' && !event.action.manual
        const now = client.getQueryData<Shared | null>(SHARED)
        if (loaded && now) void sendWaiting(now.person)
      }),
    [client, sendWaiting],
  )

  useEffect(() => {
    if (shared) {
      rememberPerson(shared.person)
      if (shared.notes) rememberNotes(shared.notes)
    } else if (shared === null) forgetPerson()
  }, [shared])

  useEffect(() => {
    if (person && !unseen.length) markNewsSeen()
  }, [person, unseen])

  useEffect(() => {
    document.documentElement.lang = language
    history.replaceState(null, '', location.pathname)
  }, [language])

  useEffect(() => {
    if (!notice?.undo) return
    const timer = setTimeout(() => {
      if (!document.activeElement?.closest('.notice')) setNotice(null)
    }, UNDO_MS)
    return () => clearTimeout(timer)
  }, [notice])

  async function run<Result>(action: () => Promise<Result>, done: (result: Result) => void): Promise<boolean> {
    if (running.current) return false
    running.current = true
    setBusy(true)
    setNotice(null)
    try {
      done(await action())
      return true
    } catch (error) {
      fail(error, explain(text, error))
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  function fail(error: unknown, explanation: string) {
    if (error instanceof SignedOutError) leave()
    else setNotice({ role: 'alert', text: explanation })
    if (error instanceof ChangedError) void refetch()
  }

  async function draw(jar: Jar, streamingOnly: boolean, folded?: Note, author?: string): Promise<Note | undefined> {
    setNotice(null)
    drawing.current = true
    try {
      return folded ?? inLanguage(await drawNote(jar.id, streamingOnly, author), language)
    } catch (error) {
      drawing.current = false
      fail(error, error instanceof RefusedError || error instanceof ServerError ? explain(text, error) : text.drawOffline)
    }
  }

  function endDraw() {
    drawing.current = false
    void refetch()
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
      if (kept && error instanceof SignedOutError) keepDraft(note.jar)
      if (!kept || refused || error instanceof SignedOutError) throw error
    }
  }

  function endSession() {
    saves.current += 1
    forgetDrafts()
    leave()
  }

  function settle(note: Note, next: State, done?: () => void): false | Promise<boolean> {
    if (next === 'binned' && (note.photos.length > 0 || note.comment) && !confirm(text.reallyBinMemory)) return false
    return run(
      () => settleNote(note, next),
      (saved) => {
        store(saved)
        const undo = next === 'done' || next === 'binned' ? () => void settle(saved, 'jar') : undefined
        setNotice({ role: 'status', text: text.settled[next], undo })
        done?.()
      },
    )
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

  const shownNotice =
    notice &&
    (notice.undo ? (
      <div className="notice undoable">
        <p role="status">{notice.text}</p>
        <button type="button" onClick={notice.undo}>
          {text.undo}
        </button>
      </div>
    ) : (
      <p className="notice" role={notice.role}>
        {notice.text}
      </p>
    ))

  if (shared) {
    const { person: self, notes } = shared
    const ownWaiting = waiting.filter(({ person, note }) => person.id === self.id && !notes?.some(({ id }) => id === note.id)).map(asNote)
    return (
      <>
        {started && unseen.length > 0 && <WhatsNew text={text} language={language} versions={unseen} onClose={() => setUnseen([])} />}
        <Jars
          text={text}
          language={language}
          loaded={notes !== undefined}
          offline={!notes && loadError ? explain(text, loadError) : undefined}
          onRetry={() => void refetch()}
          notes={[...ownWaiting, ...(notes ?? []).map((note) => inLanguage(note, language))]}
          shares={shares}
          onFile={(id, picks, done) =>
            run(
              () => fileShare(id, picks),
              (filed) => {
                filed.forEach(store)
                void refetchShares()
                setNotice({ role: 'status', text: filed.length === 1 ? text.saved(text.jars[filed[0].jar]) : text.savedAll(filed.length) })
                done()
              },
            )
          }
          onCreateKey={(done) => run(createShareKey, done)}
          onAddText={(id, added, done) =>
            run(
              () => addShareText(id, added),
              () => {
                void refetchShares()
                done()
              },
            )
          }
          onAddScreenshot={(id, picture) => run(async () => addShareScreenshot(id, await shrink(picture)), () => void refetchShares())}
          onDiscardShare={(id, done) =>
            run(
              () => discardShare(id),
              () => {
                void refetchShares()
                done()
              },
            )
          }
          notice={shownNotice}
          busy={busy}
          me={self.name}
          otter={self.otter}
          shortcut={self.shortcut}
          clearNotice={() => setNotice(null)}
          onDraw={draw}
          onDrawEnd={endDraw}
          onOpened={markUnfolded}
          onSettle={settle}
          onAdd={(note, done) =>
            run(
              () => add(self, note),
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
              <button type="button" onClick={() => run(signOutOthers, () => setNotice({ role: 'status', text: text.othersSignedOut }))}>
                {text.signOutOthers}
              </button>
              <button type="button" onClick={() => run(signOut, endSession)}>
                {text.signOut}
              </button>
            </>
          }
        />
      </>
    )
  }

  if (shared === undefined && !isFetched) return null

  return (
    <main className="welcome">
      <img src="/icon-512.png" alt="" width="160" height="160" />
      {shared === null && (
        <>
          <h1>Crinkle</h1>
          <p>{text.tagline}</p>
          <a className="primary" href="/auth/sign-in">
            {text.signIn}
          </a>
          {waitingNotes().some(({ refused }) => !refused) && <p role="status">{text.keptUntilSignIn}</p>}
        </>
      )}
      {shared === undefined && (
        <>
          <h1>Crinkle</h1>
          <p>{explain(text, loadError)}</p>
          <button type="button" className="plain" onClick={() => void refetch()}>
            {text.retry}
          </button>
        </>
      )}
      {shownNotice}
    </main>
  )
}
