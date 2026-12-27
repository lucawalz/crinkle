import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { NewNote, Note, NoteChange, Outcome } from './api.ts'
import { Bowl } from './Bowl.tsx'
import { DrawBowl } from './DrawBowl.tsx'
import { JARS, type Jar } from './jars.ts'
import { settledOn, signature, type Language, type Messages } from './messages.ts'

type List = 'jar' | 'memories' | 'bin'

const LISTED = { jar: 'jar', memories: 'done', bin: 'binned' } as const

const LIST_OF = { jar: 'jar', done: 'memories', binned: 'bin' } as const

type Page =
  | { at: 'shelf' }
  | { at: 'account' }
  | { at: List; jar: Jar }
  | { at: 'add'; jar: Jar; choose: boolean }
  | { at: 'note'; jar: Jar; id: string }
  | { at: 'edit' | 'comment'; jar: Jar; id: string }

type Props = {
  text: Messages
  language: Language
  notes: Note[]
  notice: ReactNode
  busy: boolean
  account: ReactNode
  clearNotice: () => void
  onDraw: (jar: Jar) => Promise<Note | undefined>
  onDrawEnd: () => void
  onOpened: (note: Note) => void
  onSettle: (id: string, outcome: Outcome, done: () => void) => void
  onAdd: (note: NewNote, done: () => void) => void
  onEdit: (id: string, change: NoteChange, done: () => void) => void
}

export function Jars({ text, language, notes, notice, busy, account, clearNotice, onDraw, onDrawEnd, onOpened, onSettle, onAdd, onEdit }: Props) {
  const [page, setPage] = useState<Page>({ at: 'shelf' })
  const [query, setQuery] = useState('')
  const listed = (jar: Jar, list: List) =>
    notes
      .filter((note) => note.jar === jar.id && note.state === LISTED[list])
      .sort((a, b) => Date.parse(b.settledAt ?? b.createdAt) - Date.parse(a.settledAt ?? a.createdAt))
  const inJar = (jar: Jar) => listed(jar, 'jar')
  const listName = (list: List, jar: Jar) => (list === 'jar' ? text.jars[jar.id] : text[list])
  const openIn = (jar: Jar) => notes.find((note) => note.jar === jar.id && note.state === 'open')

  useEffect(() => {
    scrollTo(0, 0)
  }, [page])

  function go(next: Page) {
    clearNotice()
    if (next.at === 'shelf') setQuery('')
    setPage(next)
  }

  function browse(at: List, jar: Jar) {
    setQuery('')
    go({ at, jar })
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
            const open = openIn(jar)
            const settled = notes.some((note) => note.jar === jar.id && note.settledAt)
            return (
              <div key={jar.id}>
                <h2>{text.jars[jar.id]}</h2>
                <small>{text.count(count)}</small>
                {count > 0 && !open ? (
                  <DrawBowl
                    text={text}
                    language={language}
                    color={jar.color}
                    notes={count}
                    onDraw={() => onDraw(jar)}
                    onDrawEnd={onDrawEnd}
                    onOpened={(note) => {
                      onOpened(note)
                      go({ at: 'note', jar, id: note.id })
                    }}
                  />
                ) : (
                  <Bowl color={jar.color} notes={count} />
                )}
                {open && (
                  <button type="button" className="primary" onClick={() => go({ at: 'note', jar, id: open.id })}>
                    {text.openNote}
                  </button>
                )}
                {(count > 0 || settled) && (
                  <button type="button" className="quiet" onClick={() => go({ at: 'jar', jar })}>
                    {text.seeAll}
                  </button>
                )}
                {!count && !open && (
                  <button type="button" className="quiet" onClick={() => go({ at: 'add', jar, choose: false })}>
                    {text.firstNote}
                  </button>
                )}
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

  const note = 'id' in page ? notes.find(({ id }) => id === page.id) : undefined

  if (note && (page.at === 'edit' || page.at === 'comment')) {
    const detail: Page = { at: 'note', jar, id: note.id }
    const Form = page.at === 'edit' ? EditNote : EditComment
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={text.cancel} onBack={() => go(detail)}>
        <Form key={note.id} text={text} note={note} onEdit={(change) => onEdit(note.id, change, () => setPage(detail))} />
      </Screen>
    )
  }

  if (note) {
    const list = note.state === 'open' ? undefined : LIST_OF[note.state]
    const origin: Page = list ? { at: list, jar } : { at: 'shelf' }
    const back = list ? listName(list, jar) : text.toShelf
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={back} onBack={() => go(origin)}>
        <NoteDetail
          key={`${note.id} ${note.state}`}
          text={text}
          language={language}
          note={note}
          onEdit={() => go({ at: 'edit', jar, id: note.id })}
          onComment={() => go({ at: 'comment', jar, id: note.id })}
          onAgain={(copy) => onAdd(copy, () => setPage(origin))}
          onSettle={(outcome) =>
            onSettle(note.id, outcome, () => {
              if (outcome === 'done') setQuery('')
              else setPage(origin)
            })
          }
        />
      </Screen>
    )
  }

  if (page.at === 'memories' || page.at === 'bin') {
    const shown = listed(jar, page.at)
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={text.jars[jar.id]} onBack={() => browse('jar', jar)}>
        <h1>{text[page.at]}</h1>
        <small>{page.at === 'bin' ? text.binLimit : text.count(shown.length)}</small>
        <Wall
          text={text}
          language={language}
          notes={shown}
          query={query}
          onQuery={setQuery}
          onOpen={(id) => go({ at: 'note', jar, id })}
          empty={<p>{page.at === 'bin' ? text.binEmpty : text.noMemories}</p>}
        />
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
      <nav>
        <button type="button" className="quiet" onClick={() => browse('memories', jar)}>
          {text.memories}
        </button>
        <button type="button" className="quiet" onClick={() => browse('bin', jar)}>
          {text.bin}
        </button>
      </nav>
      <Wall
        text={text}
        language={language}
        notes={inJar(jar)}
        query={query}
        onQuery={setQuery}
        onOpen={(id) => go({ at: 'note', jar, id })}
        empty={
          <>
            <p>{text.empty}</p>
            <button type="button" className="primary" onClick={() => go({ at: 'add', jar, choose: false })}>
              {text.firstNote}
            </button>
          </>
        }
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

function Wall({ text, language, notes, query, onQuery, onOpen, empty }: {
  text: Messages
  language: Language
  notes: Note[]
  query: string
  onQuery: (query: string) => void
  onOpen: (id: string) => void
  empty: ReactNode
}) {
  if (!notes.length) return <div className="empty">{empty}</div>
  const wanted = query.trim().toLowerCase()
  const found = notes.filter((note) => [note.title, note.text, note.comment, note.author].some((part) => part.toLowerCase().includes(wanted)))
  const month = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' })
  return (
    <>
      <input type="search" aria-label={text.search} placeholder={text.search} value={query} onChange={(event) => onQuery(event.target.value)} />
      <ul className="wall">
        {found.map((note) => (
          <li key={note.id}>
            <button type="button" className="sheet" onClick={() => onOpen(note.id)}>
              <b>{note.title}</b>
              <small>{settledOn(note, text, language) ?? `${note.author}, ${month.format(new Date(note.createdAt))}`}</small>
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

const SIGNS: Record<Outcome, string> = { done: '✓', jar: '↩\uFE0E', binned: '×' }

const OUTCOMES: Record<Note['state'], Outcome[]> = {
  open: ['done', 'jar', 'binned'],
  jar: ['done', 'binned'],
  binned: ['jar'],
  done: [],
}

function NoteDetail({ text, language, note, onEdit, onComment, onAgain, onSettle }: {
  text: Messages
  language: Language
  note: Note
  onEdit: () => void
  onComment: () => void
  onAgain: (copy: NewNote) => void
  onSettle: (outcome: Outcome) => void
}) {
  const [copyId] = useState(() => crypto.randomUUID())
  const address = webAddress(note.link)
  const title = useRef<HTMLHeadingElement>(null)

  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  return (
    <>
      <article className="sheet detail">
        <h1 ref={title} tabIndex={-1}>
          {note.title}
        </h1>
        {note.text && <p className="written">{note.text}</p>}
        {note.link && <p>{address ? <a href={address} target="_blank" rel="noreferrer">{note.link}</a> : note.link}</p>}
        {note.comment && <p className="written">{note.comment}</p>}
        <small>{signature(note, language)}</small>
        {note.settledAt && <small>{settledOn(note, text, language)}</small>}
      </article>
      <div className="outcomes">
        {OUTCOMES[note.state].map((outcome) => (
          <button type="button" className="round" key={outcome} onClick={() => onSettle(outcome)}>
            <i aria-hidden="true">{SIGNS[outcome]}</i>
            {text.outcomes[outcome]}
          </button>
        ))}
        {note.state === 'done' && (
          <button type="button" className="round" onClick={() => onAgain({ id: copyId, jar: note.jar, title: note.title, text: note.text, link: note.link })}>
            <i aria-hidden="true">↻</i>
            {text.again}
          </button>
        )}
      </div>
      {note.state === 'done' && (
        <button type="button" className="quiet" onClick={onComment}>
          {note.comment ? text.editComment : text.addComment}
        </button>
      )}
      {(note.state === 'open' || note.state === 'jar') && (
        <button type="button" className="quiet" onClick={onEdit}>
          {text.edit}
        </button>
      )}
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

function EditComment({ text, note, onEdit }: { text: Messages; note: Note; onEdit: (change: NoteChange) => void }) {
  const [comment, setComment] = useState(note.comment)
  return (
    <>
      <label>
        {text.comment}
        <textarea rows={6} autoFocus value={comment} onChange={(event) => setComment(event.target.value)} />
      </label>
      <button type="button" className="primary" onClick={() => onEdit({ comment })}>
        {text.save}
      </button>
    </>
  )
}
