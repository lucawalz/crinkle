import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { NewNote, Note, NoteChange } from './api.ts'
import { Bowl } from './Bowl.tsx'
import { JARS, type Jar } from './jars.ts'
import type { Language, Messages } from './messages.ts'

type Page =
  | { at: 'shelf' }
  | { at: 'account' }
  | { at: 'jar'; jar: Jar }
  | { at: 'add'; jar: Jar; choose: boolean }
  | { at: 'note'; jar: Jar; id: string }
  | { at: 'edit'; jar: Jar; id: string }

type Props = {
  text: Messages
  language: Language
  notes: Note[]
  notice: ReactNode
  busy: boolean
  account: ReactNode
  clearNotice: () => void
  onAdd: (note: NewNote, done: () => void) => void
  onEdit: (id: string, change: NoteChange, done: () => void) => void
}

export function Jars({ text, language, notes, notice, busy, account, clearNotice, onAdd, onEdit }: Props) {
  const [page, setPage] = useState<Page>({ at: 'shelf' })
  const [query, setQuery] = useState('')
  const inJar = (jar: Jar) => notes.filter((note) => note.jar === jar.id)

  useEffect(() => {
    scrollTo(0, 0)
  }, [page])

  function go(next: Page) {
    clearNotice()
    if (next.at === 'shelf') setQuery('')
    setPage(next)
  }

  if (page.at === 'shelf') {
    return (
      <Screen jar={JARS[0]} notice={notice} busy={busy}>
        <header>
          <h1>Crinkle</h1>
          <AddButton label={text.newIdea} onClick={() => go({ at: 'add', jar: JARS[0], choose: true })} />
        </header>
        <div className="swipe">
          {JARS.map((jar) => {
            const count = inJar(jar).length
            return (
              <div key={jar.id}>
                <button type="button" className="large" onClick={() => go({ at: 'jar', jar })}>
                  <b>{text.jars[jar.id]}</b> <small>{text.count(count)}</small>
                  <Bowl color={jar.color} notes={count} />
                </button>
                <button type="button" className="quiet" onClick={() => go(count ? { at: 'jar', jar } : { at: 'add', jar, choose: false })}>
                  {count ? text.seeAll : text.firstNote}
                </button>
              </div>
            )
          })}
        </div>
        <button type="button" className="quiet" onClick={() => go({ at: 'account' })}>
          {text.account}
        </button>
      </Screen>
    )
  }

  if (page.at === 'account') {
    return (
      <Screen jar={JARS[0]} notice={notice} busy={busy} back={text.toShelf} onBack={() => go({ at: 'shelf' })}>
        <div className="account">{account}</div>
      </Screen>
    )
  }

  const { jar } = page
  const wall: Page = { at: 'jar', jar }

  if (page.at === 'add') {
    const origin: Page = page.choose ? { at: 'shelf' } : wall
    const showAdded = () => {
      setQuery('')
      setPage(origin)
    }
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={text.cancel} onBack={() => go(origin)}>
        <AddNote text={text} jar={page.choose ? undefined : jar} count={(each) => inJar(each).length} onAdd={(note) => onAdd(note, showAdded)} />
      </Screen>
    )
  }

  const note = page.at === 'jar' ? undefined : notes.find(({ id }) => id === page.id)

  if (note && page.at === 'edit') {
    const detail: Page = { at: 'note', jar, id: note.id }
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={text.cancel} onBack={() => go(detail)}>
        <EditNote key={note.id} text={text} note={note} onEdit={(change) => onEdit(note.id, change, () => setPage(detail))} />
      </Screen>
    )
  }

  if (note) {
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={text.jars[jar.id]} onBack={() => go(wall)}>
        <NoteDetail text={text} language={language} note={note} onEdit={() => go({ at: 'edit', jar, id: note.id })} />
      </Screen>
    )
  }

  return (
    <Screen jar={jar} notice={notice} busy={busy} back={text.toJar} onBack={() => go({ at: 'shelf' })}>
      <header>
        <div>
          <h1>{text.jars[jar.id]}</h1>
          <small>{text.count(inJar(jar).length)}</small>
        </div>
        <AddButton label={text.newIdea} onClick={() => go({ at: 'add', jar, choose: false })} />
      </header>
      <Wall
        text={text}
        language={language}
        notes={inJar(jar)}
        query={query}
        onQuery={setQuery}
        onOpen={(id) => go({ at: 'note', jar, id })}
        onFirst={() => go({ at: 'add', jar, choose: false })}
      />
    </Screen>
  )
}

function Screen({ jar, notice, busy, back, onBack, children }: {
  jar: Jar
  notice: ReactNode
  busy: boolean
  back?: string
  onBack?: () => void
  children: ReactNode
}) {
  return (
    <main className="screen" inert={busy} style={{ '--jar': jar.color } as CSSProperties}>
      {back && (
        <button type="button" className="back" onClick={onBack}>
          <span aria-hidden="true">‹ </span>
          {back}
        </button>
      )}
      {notice}
      {children}
    </main>
  )
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="add" aria-label={label} onClick={onClick}>
      +
    </button>
  )
}

function Wall({ text, language, notes, query, onQuery, onOpen, onFirst }: {
  text: Messages
  language: Language
  notes: Note[]
  query: string
  onQuery: (query: string) => void
  onOpen: (id: string) => void
  onFirst: () => void
}) {
  if (!notes.length) {
    return (
      <div className="empty">
        <p>{text.empty}</p>
        <button type="button" className="primary" onClick={onFirst}>
          {text.firstNote}
        </button>
      </div>
    )
  }
  const wanted = query.trim().toLowerCase()
  const found = notes.filter((note) => [note.title, note.text, note.author].some((part) => part.toLowerCase().includes(wanted)))
  const month = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' })
  return (
    <>
      <input type="search" aria-label={text.search} placeholder={text.search} value={query} onChange={(event) => onQuery(event.target.value)} />
      <ul className="wall">
        {found.map((note) => (
          <li key={note.id}>
            <button type="button" className="sheet" onClick={() => onOpen(note.id)}>
              <b>{note.title}</b>
              <small>
                {note.author}, {month.format(new Date(note.createdAt))}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {!found.length && <p className="empty">{text.notFound}</p>}
    </>
  )
}

const WITHOUT_SCHEME = /^[^\s/:@]+\.[^\s/:@]{2,}(\/\S*)?$/

function webAddress(link: string): string | undefined {
  const address = URL.parse(WITHOUT_SCHEME.test(link.trim()) ? `https://${link.trim()}` : link)
  return address && ['http:', 'https:'].includes(address.protocol) ? address.href : undefined
}

function NoteDetail({ text, language, note, onEdit }: { text: Messages; language: Language; note: Note; onEdit: () => void }) {
  const address = webAddress(note.link)
  const time = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' })
  return (
    <>
      <article className="sheet detail">
        <h1>{note.title}</h1>
        {note.text && <p className="written">{note.text}</p>}
        {note.link && <p>{address ? <a href={address} target="_blank" rel="noreferrer">{note.link}</a> : note.link}</p>}
        <small>
          {note.author}, {time.format(new Date(note.createdAt))}
        </small>
      </article>
      <button type="button" className="round" onClick={onEdit}>
        <i aria-hidden="true">✎</i>
        {text.edit}
      </button>
    </>
  )
}

function AddNote({ text, jar, count, onAdd }: { text: Messages; jar?: Jar; count: (jar: Jar) => number; onAdd: (note: NewNote) => void }) {
  const [title, setTitle] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const sent = useRef<NewNote>(null)

  function put(into: Jar) {
    if (!title.trim()) {
      field.current?.focus()
      return
    }
    if (sent.current?.title !== title || sent.current.jar !== into.id) sent.current = { id: crypto.randomUUID(), jar: into.id, title }
    onAdd(sent.current)
  }

  return (
    <>
      <div className="sheet writing">
        <textarea ref={field} autoFocus aria-label={text.idea} placeholder={text.writeIdea} value={title} onChange={(event) => setTitle(event.target.value)} />
      </div>
      {jar ? (
        <button type="button" className="primary" onClick={() => put(jar)}>
          {text.putInJar}
        </button>
      ) : (
        <>
          <p className="hint">{text.tapJar}</p>
          <div className="pick">
            {JARS.map((each) => (
              <button type="button" key={each.id} onClick={() => put(each)}>
                <Bowl color={each.color} notes={count(each)} />
                {text.jars[each.id]}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}

function EditNote({ text, note, onEdit }: { text: Messages; note: Note; onEdit: (change: NoteChange) => void }) {
  const [before] = useState(note)
  const [change, setChange] = useState<NoteChange>({})
  const field = useRef<HTMLTextAreaElement>(null)
  const now = { ...before, ...change }

  function save() {
    if (!now.title.trim()) field.current?.focus()
    else onEdit(change)
  }

  return (
    <>
      <div className="sheet writing">
        <textarea ref={field} aria-label={text.idea} value={now.title} onChange={(event) => setChange({ ...change, title: event.target.value })} />
      </div>
      <label>
        {text.details}
        <textarea rows={6} value={now.text} onChange={(event) => setChange({ ...change, text: event.target.value })} />
      </label>
      <label>
        {text.link}
        <input inputMode="url" autoCapitalize="none" autoCorrect="off" value={now.link} onChange={(event) => setChange({ ...change, link: event.target.value })} />
      </label>
      <button type="button" className="primary" onClick={save}>
        {text.save}
      </button>
    </>
  )
}
