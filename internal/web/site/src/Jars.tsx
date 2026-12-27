import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { isOnMap, mentions, refOf, titleOf, type NewNote, type Note, type NoteChange, type Outcome, type State, type TitleRef } from './api.ts'
import { Bowl } from './Bowl.tsx'
import { DrawBowl } from './DrawBowl.tsx'
import { JARS, type Jar } from './jars.ts'
import { explainRefusal, settledOn, signature, type Language, type Messages } from './messages.ts'
import { BigMap, EditPlace, PlaceOfNote, type MapSettings } from './places.tsx'
import { FullPhoto, Photos } from './photos.tsx'
import { RouteFile } from './route.tsx'
import { Credits, Matches, StreamingOn, TitleFacts } from './titles.tsx'
import { draft, forgetDraft, keepDraft, type Draft } from './waiting.ts'
import { useUploads } from './uploads.ts'

type Page =
  | { at: 'shelf' }
  | { at: 'account' }
  | { at: 'about' }
  | { at: 'map' }
  | { at: Outcome; jar: Jar }
  | { at: 'add'; jar?: Jar; origin: Page }
  | { at: 'note' | 'edit' | 'comment' | 'match' | 'place'; jar: Jar; id: string; fromMap?: boolean }
  | { at: 'photo'; jar: Jar; id: string; photo: string; fromMap?: boolean }

type Props = {
  text: Messages
  language: Language
  loaded: boolean
  notes: Note[]
  notice: ReactNode
  busy: boolean
  account: ReactNode
  clearNotice: () => void
  onDraw: (jar: Jar, streamingOnly: boolean, folded?: Note) => Promise<Note | undefined>
  onDrawEnd: () => void
  onOpened: (note: Note) => void
  onSettle: (note: Note, next: State, done: () => void) => void
  onAdd: (note: NewNote, done: () => void) => void
  onDiscard: (id: string) => void
  onEdit: (id: string, change: NoteChange, done: () => void) => void
  onUpload: (note: string, photo: string, image: Blob) => Promise<void>
  onDeletePhoto: (note: string, photo: string, done: () => void) => void
}

export function Jars({ text, language, loaded, notes, notice, busy, account, clearNotice, onDraw, onDrawEnd, onOpened, onSettle, onAdd, onDiscard, onEdit, onUpload, onDeletePhoto }: Props) {
  const [page, setPage] = useState<Page>({ at: 'shelf' })
  const [query, setQuery] = useState('')
  const [front, setFront] = useState(JARS[0])
  const [streamingOnly, setStreamingOnly] = useState(false)
  const { uploads, upload, drop } = useUploads(onUpload)
  const [mapSettings, setMapSettings] = useState<MapSettings>({ hidden: [] })
  const notesIn = (jar: Jar, state: Outcome) =>
    notes
      .filter((note) => note.jar === jar.id && note.state === state)
      .sort((a, b) => Date.parse(b.settledAt ?? b.createdAt) - Date.parse(a.settledAt ?? a.createdAt))
  const inJar = (jar: Jar) => notesIn(jar, 'jar')
  const openIn = (jar: Jar) => notes.find((note) => note.jar === jar.id && note.state === 'open')
  const ballsIn = (jar: Jar) => inJar(jar).length + (openIn(jar)?.folded ? 1 : 0)

  useEffect(() => {
    scrollTo(0, 0)
  }, [page])

  function go(next: Page) {
    clearNotice()
    if (next.at === 'shelf') setQuery('')
    setPage(next)
  }

  function browse(at: Outcome, jar: Jar) {
    setQuery('')
    go({ at, jar })
  }

  if (page.at === 'shelf') {
    return (
      <Screen jar={front} notice={notice} busy={busy}>
        <header>
          <h1>Crinkle</h1>
          <AddButton label={text.newIdea} onClick={() => go({ at: 'add', origin: page })} />
        </header>
        <Swipe front={front} onFront={setFront}>
          {JARS.map((jar) => {
            const count = inJar(jar).length
            const open = openIn(jar)
            const folded = open?.folded ? open : undefined
            const drawable = !open && inJar(jar).some((note) => !note.resting && !note.waiting)
            const offersDraw = folded || drawable
            const label = folded ? text.unfold : text.drawAny
            const settled = notes.some((note) => note.jar === jar.id && note.settledAt)
            return (
              <div key={jar.id} inert={jar !== front}>
                <h2>{text.jars[jar.id]}</h2>
                <small>{loaded ? text.count(count) : text.notLoaded}</small>
                {folded && <p className="hint">{text.drawnForYou}</p>}
                {offersDraw && jar === front ? (
                  <DrawBowl
                    text={text}
                    language={language}
                    color={jar.color}
                    label={label}
                    notes={ballsIn(jar)}
                    onDraw={() => onDraw(jar, streamingOnly && jar.matchSource === 'titles', folded)}
                    onDrawEnd={onDrawEnd}
                    onOpened={(note) => {
                      onOpened(note)
                      go({ at: 'note', jar, id: note.id })
                    }}
                  />
                ) : (
                  <Bowl color={jar.color} notes={ballsIn(jar)} />
                )}
                {offersDraw && jar !== front && <span className="plain draw">{label}</span>}
                {drawable && jar.matchSource === 'titles' && (
                  <label className="streaming-only">
                    <input type="checkbox" role="switch" checked={streamingOnly} onChange={(event) => setStreamingOnly(event.target.checked)} />
                    {text.streamingOnly}
                  </label>
                )}
                {!open && !drawable && inJar(jar).some((note) => note.resting) && <p className="hint">{text.onlyResting}</p>}
                {open && !folded && (
                  <button type="button" className="primary" onClick={() => go({ at: 'note', jar, id: open.id })}>
                    {text.openNote}
                  </button>
                )}
                {(count > 0 || settled) && (
                  <button type="button" className="quiet" onClick={() => go({ at: 'jar', jar })}>
                    {text.seeAll}
                  </button>
                )}
                {text.jarHints[jar.id] && <p className="hint">{text.jarHints[jar.id]}</p>}
                {loaded && !count && !open && (
                  <button type="button" className="quiet" onClick={() => go({ at: 'add', jar, origin: { at: 'jar', jar } })}>
                    {text.firstNote}
                  </button>
                )}
              </div>
            )
          })}
        </Swipe>
        <div className="strip" role="group" aria-label={text.allJars}>
          {JARS.map((jar) => (
            <button type="button" key={jar.id} aria-label={text.jars[jar.id]} aria-pressed={jar === front} onClick={() => setFront(jar)}>
              <Bowl color={jar.color} notes={ballsIn(jar)} />
            </button>
          ))}
        </div>
        <nav>
          {notes.some(isOnMap) && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setMapSettings({ hidden: [] })
                go({ at: 'map' })
              }}
            >
              {text.map}
            </button>
          )}
          <button type="button" className="quiet" onClick={() => go({ at: 'account' })}>
            {text.account}
          </button>
        </nav>
      </Screen>
    )
  }

  if (page.at === 'account') {
    return (
      <Screen jar={front} notice={notice} busy={busy} back={text.toShelf} onBack={() => go({ at: 'shelf' })}>
        <div className="account">
          {account}
          <button type="button" className="quiet" onClick={() => go({ at: 'about' })}>
            {text.about}
          </button>
        </div>
      </Screen>
    )
  }

  if (page.at === 'map') {
    return (
      <Screen jar={front} notice={notice} busy={busy} back={text.toShelf} onBack={() => go({ at: 'shelf' })}>
        <BigMap
          text={text}
          language={language}
          notes={notes}
          settings={mapSettings}
          onSettings={(change) => setMapSettings((current) => ({ ...current, ...change }))}
          onOpen={({ id, jar }) => go({ at: 'note', jar: JARS.find((each) => each.id === jar)!, id, fromMap: true })}
        />
      </Screen>
    )
  }

  if (page.at === 'about') {
    return (
      <Screen jar={front} notice={notice} busy={busy} back={text.account} onBack={() => go({ at: 'account' })}>
        <Credits text={text} />
      </Screen>
    )
  }

  if (page.at === 'add') {
    const { origin } = page
    const picked = page.jar && origin.at === 'shelf'
    const showAdded = (into: Jar) => {
      forgetDraft()
      setQuery('')
      setFront(into)
      setPage(origin)
    }
    const leave = () => {
      if (!picked) forgetDraft()
      go(picked ? { at: 'add', origin } : origin)
    }
    return (
      <Screen jar={page.jar ?? front} notice={notice} busy={busy} back={picked ? text.back : text.cancel} onBack={leave}>
        <AddNote
          text={text}
          jar={page.jar}
          count={(each) => inJar(each).length}
          onJar={(jar) => go({ ...page, jar })}
          onAdd={(note, into) => onAdd(note, () => showAdded(into))}
        />
      </Screen>
    )
  }

  const { jar } = page
  const wall: Page = { at: 'jar', jar }

  const note = 'id' in page ? notes.find(({ id }) => id === page.id) : undefined
  const fromMap = 'fromMap' in page && page.fromMap
  const detailOf = ({ id }: Note): Page => ({ at: 'note', jar, id, fromMap })
  const wayBack = (list: Page, label: string) => (fromMap ? { origin: { at: 'map' } as const, back: text.map } : { origin: list, back: label })

  if (note?.waiting) {
    const { origin, back } = wayBack(wall, text.jars[jar.id])
    const discard = () => {
      onDiscard(note.id)
      go(origin)
    }
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={back} onBack={() => go(origin)}>
        <NoteSheet text={text} language={language} note={note} />
        <p className="hint">{note.waiting.refused ? explainRefusal(note.waiting.refused, text) : text.waiting}</p>
        <div className="outcomes">
          <button type="button" className="round" onClick={discard}>
            <i aria-hidden="true">{SIGNS.binned}</i>
            {text.actions.binned}
          </button>
        </div>
      </Screen>
    )
  }

  if (note && page.at === 'photo' && note.photos.includes(page.photo)) {
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={text.back} onBack={() => go(detailOf(note))}>
        <FullPhoto text={text} note={note} photo={page.photo} onDelete={() => onDeletePhoto(note.id, page.photo, () => setPage(detailOf(note)))} />
      </Screen>
    )
  }

  if (note && (page.at === 'edit' || page.at === 'comment' || page.at === 'match' || page.at === 'place')) {
    const Form = { edit: EditNote, comment: EditComment, match: MatchNote, place: EditPlace }[page.at]
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={text.cancel} onBack={() => go(detailOf(note))}>
        <Form key={note.id} text={text} language={language} jar={jar} note={note} onEdit={(change) => onEdit(note.id, change, () => setPage(detailOf(note)))} />
      </Screen>
    )
  }

  if (note) {
    const { origin, back } = wayBack(
      note.state === 'open' ? { at: 'shelf' } : { at: note.state, jar },
      { open: text.toShelf, jar: text.jars[jar.id], ...text.lists }[note.state],
    )
    const open = (at: 'edit' | 'match' | 'place' | 'comment') => go({ at, jar, id: note.id, fromMap })
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={back} onBack={() => go(origin)}>
        <NoteDetail
          key={`${note.id} ${note.state}`}
          text={text}
          language={language}
          jar={jar}
          note={note}
          choosable={!openIn(jar)}
          onEdit={() => open('edit')}
          onMatch={() => open('match')}
          onPlace={() => open('place')}
          onComment={() => open('comment')}
          onRoute={(change) => onEdit(note.id, change, () => {})}
          photos={
            <Photos
              text={text}
              note={note}
              upload={uploads[note.id]}
              onOpen={(photo) => go({ at: 'photo', jar, id: note.id, photo, fromMap })}
              onUpload={(chosen, kept) => void upload(note.id, chosen, kept)}
              onDrop={() => drop(note.id)}
            />
          }
          onAgain={(copy) => onAdd(copy, () => setPage(origin))}
          onSettle={(next) =>
            onSettle(note, next, () => {
              if (next === 'done') setQuery('')
              else if (next !== 'open') setPage(origin)
            })
          }
        />
      </Screen>
    )
  }

  if (page.at === 'done' || page.at === 'binned') {
    const shown = notesIn(jar, page.at)
    return (
      <Screen jar={jar} notice={notice} busy={busy} back={text.jars[jar.id]} onBack={() => browse('jar', jar)}>
        <h1>{text.lists[page.at]}</h1>
        <small>{page.at === 'binned' ? text.binLimit : text.count(shown.length)}</small>
        <Wall
          jar={jar}
          text={text}
          language={language}
          notes={shown}
          query={query}
          onQuery={setQuery}
          onOpen={(id) => go({ at: 'note', jar, id })}
          empty={<p>{text.nothingSettled[page.at]}</p>}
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
        <AddButton label={text.newIdea} onClick={() => go({ at: 'add', jar, origin: wall })} />
      </header>
      <nav>
        <button type="button" className="quiet" onClick={() => browse('done', jar)}>
          {text.lists.done}
        </button>
        <button type="button" className="quiet" onClick={() => browse('binned', jar)}>
          {text.lists.binned}
        </button>
      </nav>
      <Wall
        jar={jar}
        text={text}
        language={language}
        notes={inJar(jar)}
        query={query}
        onQuery={setQuery}
        onOpen={(id) => go({ at: 'note', jar, id })}
        empty={
          <>
            <p>{text.empty}</p>
            <button type="button" className="primary" onClick={() => go({ at: 'add', jar, origin: wall })}>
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

function Swipe({ front, onFront, children }: { front: Jar; onFront: (jar: Jar) => void; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null)
  const jarInView = ({ scrollLeft, clientWidth }: HTMLElement): Jar | undefined => JARS[Math.round(scrollLeft / clientWidth)]

  useLayoutEffect(() => {
    if (jarInView(row.current!) !== front) row.current!.scrollLeft = JARS.indexOf(front) * row.current!.clientWidth
  }, [front])

  return (
    <div className="swipe" ref={row} onScroll={(event) => onFront(jarInView(event.currentTarget) ?? front)}>
      {children}
    </div>
  )
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="add" aria-label={label} onClick={onClick}>
      +
    </button>
  )
}

function Wall({ jar, text, language, notes, query, onQuery, onOpen, empty }: {
  jar: Jar
  text: Messages
  language: Language
  notes: Note[]
  query: string
  onQuery: (query: string) => void
  onOpen: (id: string) => void
  empty: ReactNode
}) {
  if (!notes.length) return <div className="empty">{empty}</div>
  const found = notes.filter((note) => mentions(note, query.trim().toLowerCase()))
  const month = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' })
  return (
    <>
      <input type="search" aria-label={text.search} placeholder={text.search} value={query} onChange={(event) => onQuery(event.target.value)} />
      <ul className="wall">
        {found.map((note) => (
          <li key={note.id}>
            <button type="button" className="sheet" onClick={() => onOpen(note.id)}>
              <b>{titleOf(note)}</b>
              {note.waiting && <small className="mark">{note.waiting.refused ? text.notAdded : text.waiting}</small>}
              {note.state === 'jar' && jar.matchSource && !note.match && !note.waiting && <small className="mark">{text.whichOne[jar.matchSource]}</small>}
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

const SIGNS: Record<State, string> = { open: '↑\uFE0E', done: '✓', jar: '↩\uFE0E', binned: '×' }

const NEXT_STATES: Record<State, State[]> = {
  open: ['done', 'jar', 'binned'],
  jar: ['open', 'done', 'binned'],
  binned: ['jar'],
  done: [],
}

function NoteDetail({ text, language, jar, note, choosable, photos, onEdit, onMatch, onPlace, onComment, onRoute, onAgain, onSettle }: {
  text: Messages
  language: Language
  jar: Jar
  note: Note
  choosable: boolean
  photos: ReactNode
  onEdit: () => void
  onMatch: () => void
  onPlace: () => void
  onComment: () => void
  onRoute: (change: NoteChange) => void
  onAgain: (copy: NewNote) => void
  onSettle: (next: State) => void
}) {
  const [copyId] = useState(() => crypto.randomUUID())
  return (
    <>
      <NoteSheet text={text} language={language} note={note} />
      {note.match?.about && <TitleFacts text={text} language={language} title={titleOf(note)} kind={note.match.kind} about={note.match.about} />}
      {!note.settledAt && note.match?.about && <StreamingOn text={text} language={language} streaming={note.match.about.streaming} checkedAt={note.match.checkedAt} />}
      {(note.place || note.route) && <PlaceOfNote text={text} language={language} place={note.place} route={note.route} />}
      {note.state === 'done' && photos}
      <div className="outcomes">
        {NEXT_STATES[note.state].filter((next) => next !== 'open' || choosable).map((next) => (
          <button type="button" className="round" key={next} onClick={() => onSettle(next)}>
            <i aria-hidden="true">{SIGNS[next]}</i>
            {text.actions[next]}
          </button>
        ))}
        {note.state === 'done' && (
          <button type="button" className="round" onClick={() => onAgain({ id: copyId, jar: note.jar, title: note.title, text: note.text, link: note.link, match: refOf(note), place: note.place ?? undefined, route: note.route ?? undefined })}>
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
        <nav>
          {jar.matchSource && (
            <button type="button" className="quiet" onClick={onMatch}>
              {note.match ? text.otherMatch : text.whichOne[jar.matchSource]}
            </button>
          )}
          {jar.places && (
            <button type="button" className="quiet" onClick={onPlace}>
              {note.place ? text.changePlace : text.addPlace}
            </button>
          )}
          <button type="button" className="quiet" onClick={onEdit}>
            {text.edit}
          </button>
        </nav>
      )}
      {jar.routes && (note.state === 'open' || note.state === 'jar') && <RouteFile text={text} note={note} onEdit={onRoute} />}
    </>
  )
}

function NoteSheet({ text, language, note }: { text: Messages; language: Language; note: Note }) {
  const address = webAddress(note.link)
  const title = useRef<HTMLHeadingElement>(null)

  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  return (
    <article className="sheet detail">
      <h1 ref={title} tabIndex={-1}>
        {titleOf(note)}
      </h1>
      {note.text && <p className="written">{note.text}</p>}
      {note.link && <p>{address ? <a href={address} target="_blank" rel="noreferrer">{note.link}</a> : note.link}</p>}
      {note.comment && <p className="written">{note.comment}</p>}
      <small>{signature(note, language)}</small>
      {note.settledAt && <small>{settledOn(note, text, language)}</small>}
    </article>
  )
}

function AddNote({ text, jar, count, onJar, onAdd }: {
  text: Messages
  jar?: Jar
  count: (jar: Jar) => number
  onJar: (jar: Jar) => void
  onAdd: (note: NewNote, into: Jar) => void
}) {
  const [{ title, ...details }, setContent] = useState(draft)
  const sent = useRef<{ id: string; content: string }>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  function write(change: Partial<Draft>) {
    const content = { title, ...details, ...change }
    setContent(content)
    keepDraft(content)
  }

  function put(into: Jar, match?: TitleRef) {
    if (!title.trim()) {
      field.current?.focus()
      return
    }
    const note = { jar: into.id, title, match, ...(into.recipe ? details : {}) }
    const content = JSON.stringify(note)
    const id = sent.current?.content === content ? sent.current.id : crypto.randomUUID()
    sent.current = { id, content }
    onAdd({ id, ...note }, into)
  }

  return (
    <>
      <div className="sheet writing">
        <textarea ref={field} autoFocus aria-label={text.idea} placeholder={text.writeIdea} value={title} onChange={(event) => write({ title: event.target.value })} />
      </div>
      {jar && text.jarHints[jar.id] && <p className="hint">{text.jarHints[jar.id]}</p>}
      {jar?.matchSource && <Matches text={text} source={jar.matchSource} typed={title} onPick={(match) => put(jar, match)} />}
      {jar?.recipe && <DetailFields text={text} jar={jar} details={details} onChange={write} />}
      {jar ? (
        <button type="button" className="primary" onClick={() => put(jar)}>
          {jar.matchSource ? text.saveAsTyped : text.save}
        </button>
      ) : (
        <>
          <p className="hint">{text.tapJar}</p>
          <div className="pick">
            {JARS.map((each) => (
              <button type="button" key={each.id} onClick={() => (each.matchSource && title.trim() ? onJar(each) : put(each))}>
                <Bowl color={each.color} notes={count(each)} />
                {text.jars[each.id]}
                {text.jarHints[each.id] && <small>{text.jarHints[each.id]}</small>}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}

type Details = Pick<Note, 'text' | 'link'>

function DetailFields({ text, jar, details, onChange }: { text: Messages; jar: Jar; details: Details; onChange: (change: Partial<Details>) => void }) {
  return (
    <>
      <label>
        {jar.recipe ? text.recipe : text.details}
        <textarea value={details.text} onChange={(event) => onChange({ text: event.target.value })} />
      </label>
      {jar.recipe && details.link.trim() && !details.text.trim() && <p className="hint">{text.pasteRecipe}</p>}
      <label>
        {text.link}
        <input inputMode="url" autoCapitalize="none" autoCorrect="off" value={details.link} onChange={(event) => onChange({ link: event.target.value })} />
      </label>
    </>
  )
}

function EditNote({ text, jar, note, onEdit }: { text: Messages; jar: Jar; note: Note; onEdit: (change: NoteChange) => void }) {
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
      {note.match?.about?.title ? (
        <h1>{note.match.about.title}</h1>
      ) : (
        <div className="sheet writing">
          <textarea ref={field} aria-label={text.idea} value={now.title} onChange={(event) => setChange({ ...change, title: event.target.value })} />
        </div>
      )}
      <DetailFields text={text} jar={jar} details={now} onChange={(added) => setChange({ ...change, ...added })} />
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

function MatchNote({ text, jar, note, onEdit }: { text: Messages; jar: Jar; note: Note; onEdit: (change: NoteChange) => void }) {
  const [typed, setTyped] = useState(note.title)
  return (
    <>
      <h1>{jar.matchSource && text.whichOne[jar.matchSource]}</h1>
      <input type="search" aria-label={text.search} value={typed} onChange={(event) => setTyped(event.target.value)} />
      {jar.matchSource && <Matches text={text} source={jar.matchSource} typed={typed} onPick={(match) => onEdit({ match })} />}
    </>
  )
}
