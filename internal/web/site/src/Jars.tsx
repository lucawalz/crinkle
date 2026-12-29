import { AnimatePresence } from 'motion/react'
import { type CSSProperties, lazy, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { mentions, refOf, titleOf, type NewNote, type Note, type NoteChange, type PickedIdea, type WaitingShare, type Place, type Route, type Outcome, type State, type TitleRef } from './api.ts'
import { seedOf } from './crumple.ts'
import { Cover } from './Cover.tsx'
import { Egg } from './Egg.tsx'
import { Icon, IconButton } from './Icon.tsx'
import { Otter } from './Otter.tsx'
import { JarPick } from './JarPick.tsx'
import { JARS, type Jar } from './jars.ts'
import { linkName, webAddress } from './links.ts'
import { explainRefusal, firstName, settledOn, signature, type Language, type Messages } from './messages.ts'
import { BigMap, FoundPlaces, MapOfNote, PlaceFields, type MapSettings } from './places.tsx'
import { FullPhoto, Photos } from './photos.tsx'
import { RouteFile } from './route.tsx'
import { Credits, Matches, StreamingOn, TitleFacts } from './titles.tsx'
import { drawSheet, fitTitle, PAPERS, type PaperColor } from './paper.ts'
import { SwipeRow, type RowAction, type RowActions } from './SwipeRow.tsx'
import { Shelf } from './Shelf.tsx'
import { SharePage, WaitingList } from './Waiting.tsx'
import { usePaper } from './usePaper.ts'
import { slideIn, type Move } from './slide.ts'
import { arrive, useTrail } from './trail.ts'
import { changeOf, draftOf, hasDraft, keepChange, keepDraft, type Draft } from './waiting.ts'
import { NewsList } from './WhatsNew.tsx'
import { newsVersions } from './news.ts'
import { useUploads } from './uploads.ts'

const SharingPage = lazy(() => import('./Sharing.tsx').then(({ SharingPage }) => ({ default: SharingPage })))

type Page =
  | { at: 'shelf' }
  | { at: 'jars' }
  | { at: 'account' }
  | { at: 'about' }
  | { at: 'news' }
  | { at: 'map' }
  | { at: 'waiting' }
  | { at: 'sharing' }
  | { at: 'share'; share: number }
  | { at: Outcome; jar: Jar }
  | { at: 'add'; jar: Jar; origin: Page }
  | { at: 'note' | 'edit' | 'comment'; jar: Jar; id: string; fromMap?: boolean }
  | { at: 'photo'; jar: Jar; id: string; photo: string; fromMap?: boolean }

function Arrival() {
  useLayoutEffect(arrive, [])
  return null
}

const SHEETS = ['add', 'edit', 'comment']

function moveOf(from: Page, to: Page, back: boolean): Move {
  if (SHEETS.includes((back ? from : to).at)) return back ? 'down' : 'up'
  return back ? 'back' : 'forward'
}

type Props = {
  text: Messages
  language: Language
  loaded: boolean
  offline?: string
  outdated: boolean
  onRetry: () => void
  notes: Note[]
  shares: WaitingShare[]
  onFile: (id: number, picks: PickedIdea[], done: () => void) => void
  onCreateKey: (done: (key: string) => void) => void
  onAddText: (id: number, added: string, done: () => void) => void
  onAddScreenshot: (id: number, picture: File) => void
  onDiscardShare: (id: number, done: () => void) => Promise<boolean>
  notice: ReactNode
  busy: boolean
  account: ReactNode
  me: string
  otter?: boolean
  shortcut?: string
  clearNotice: () => void
  onDraw: (jar: Jar, streamingOnly: boolean, folded?: Note, author?: string) => Promise<Note | undefined>
  onDrawEnd: () => void
  onOpened: (note: Note) => void
  onSettle: (note: Note, next: State, done?: () => void) => false | Promise<boolean>
  onAdd: (note: NewNote, done: () => void) => void
  onDiscard: (id: string) => void
  onEdit: (id: string, change: NoteChange, done: () => void) => void
  onUpload: (note: string, photo: string, image: Blob) => Promise<void>
  onDeletePhoto: (note: string, photo: string, done: () => void) => void
}

export function Jars({ text, language, loaded, offline, outdated, onRetry, notes, shares, onFile, onCreateKey, onAddText, onAddScreenshot, onDiscardShare, notice, busy, account, me, otter, shortcut, clearNotice, onDraw, onDrawEnd, onOpened, onSettle, onAdd, onDiscard, onEdit, onUpload, onDeletePhoto }: Props) {
  const [query, setQuery] = useState('')
  const { page, open: openPage, goBack } = useTrail<Page>({ at: 'shelf' }, moveOf, clearNotice)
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
  const authors = [...new Set([...notes.map(({ author }) => author), me])].sort()
  const colorOf = (author: string, jar: Jar['id']): PaperColor => `${jar} ${authors.indexOf(author) % 2 ? 'dark' : 'light'}`

  if (page.at === 'shelf' && query) setQuery('')

  function go(next: Page, still?: boolean) {
    clearNotice()
    openPage(next, still)
  }

  function back(to: Page) {
    clearNotice()
    goBack(to)
  }

  function browse(at: Outcome, jar: Jar) {
    setQuery('')
    go({ at, jar })
  }

  function backToList(at: Outcome, jar: Jar) {
    setQuery('')
    back({ at, jar })
  }

  if (page.at === 'shelf') {
    return (
      <Screen shelf notice={notice} busy={busy}>
        <Shelf
          text={text}
          loaded={loaded}
          offline={offline}
          outdated={outdated}
          notes={notes}
          colorOf={colorOf}
          front={front}
          streamingOnly={streamingOnly}
          onRetry={onRetry}
          onFront={setFront}
          onStreamingOnly={setStreamingOnly}
          onDraw={onDraw}
          onDrawEnd={onDrawEnd}
          onOpened={onOpened}
          onNote={(jar, id, unfolded) => go({ at: 'note', jar, id }, unfolded)}
          onList={(jar) => go({ at: 'jar', jar })}
          onAdd={(toList) => go({ at: 'add', jar: front, origin: toList ? { at: 'jar', jar: front } : page })}
          waitingShares={shares.length}
          onWaiting={() => go({ at: 'waiting' })}
          onAllJars={() => go({ at: 'jars' })}
          onMap={() => {
            setMapSettings({ hidden: [] })
            go({ at: 'map' })
          }}
          otter={otter}
          onAccount={() => go({ at: 'account' })}
        />
      </Screen>
    )
  }

  if (page.at === 'jars') {
    return (
      <Screen notice={notice} busy={busy} back={text.back} onBack={() => back({ at: 'shelf' })}>
        <h1>{text.allJars}</h1>
        <ul className="jars">
          {JARS.map((jar) => (
            <li key={jar.id}>
              <button
                type="button"
                onClick={() => {
                  setFront(jar)
                  back({ at: 'shelf' })
                }}
              >
                <Icon shape={jar.id} />
                <span>
                  <b>{text.jars[jar.id]}</b>
                  <small>{[loaded ? text.count(inJar(jar).length) : text.notLoaded, text.jarHints[jar.id]].filter(Boolean).join(', ')}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Screen>
    )
  }

  if (page.at === 'account') {
    return (
      <Screen notice={notice} busy={busy} back={text.toShelf} onBack={() => back({ at: 'shelf' })}>
        <div className="account">
          {otter && <Otter />}
          <h1>{text.hello(me)}</h1>
          {shortcut && (
            <button type="button" onClick={() => go({ at: 'sharing' })}>
              {text.sharing}
            </button>
          )}
          {newsVersions.length > 0 && (
            <button type="button" onClick={() => go({ at: 'news' })}>
              {text.whatsNew}
            </button>
          )}
          <button type="button" onClick={() => go({ at: 'about' })}>
            {text.about}
          </button>
          {account}
        </div>
        {otter && <Egg text={text} />}
      </Screen>
    )
  }

  if (page.at === 'map') {
    return (
      <Screen notice={notice} busy={busy} back={text.toShelf} onBack={() => back({ at: 'shelf' })}>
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

  if (page.at === 'waiting' || page.at === 'share') {
    const share = page.at === 'share' ? shares.find(({ id }) => id === page.share) : undefined
    const left = () => goBack(shares.length > 1 ? { at: 'waiting' } : { at: 'shelf' })
    return (
      <Screen notice={notice} busy={busy} back={share ? text.waitingForYou : text.toShelf} onBack={() => back({ at: share ? 'waiting' : 'shelf' })}>
        {share ? (
          <SharePage
            key={share.id}
            text={text}
            language={language}
            share={share}
            notes={notes}
            onFile={(picks) => onFile(share.id, picks, left)}
            onAddText={(added, done) => onAddText(share.id, added, done)}
            onAddScreenshot={(picture) => onAddScreenshot(share.id, picture)}
            onDiscard={() => onDiscardShare(share.id, left)}
          />
        ) : (
          <WaitingList text={text} language={language} shares={shares} onOpen={(id) => go({ at: 'share', share: id })} onDiscard={(id) => confirm(text.reallyDiscard) && onDiscardShare(id, () => {})} />
        )}
      </Screen>
    )
  }

  if (page.at === 'sharing') {
    return (
      <Screen notice={notice} busy={busy} back={text.account} onBack={() => back({ at: 'account' })}>
        <Suspense>
          {shortcut && <SharingPage text={text} shortcut={shortcut} onCreateKey={onCreateKey} />}
          <Arrival />
        </Suspense>
      </Screen>
    )
  }

  if (page.at === 'news') {
    return (
      <Screen notice={notice} busy={busy} back={text.account} onBack={() => back({ at: 'account' })}>
        <NewsList text={text} language={language} versions={newsVersions} />
      </Screen>
    )
  }

  if (page.at === 'about') {
    return (
      <Screen notice={notice} busy={busy} back={text.account} onBack={() => back({ at: 'account' })}>
        <Credits text={text} />
      </Screen>
    )
  }

  if (page.at === 'add') {
    const { origin } = page
    const showAdded = (into: Jar) => {
      keepDraft(into.id)
      setQuery('')
      setFront(into)
      goBack(origin)
    }
    const leave = (from: Jar, hasRoute: boolean) => {
      if ((hasRoute || hasDraft(from.id)) && !confirm(text.reallyDiscardUnsaved)) return
      keepDraft(from.id)
      back(origin)
    }
    return (
      <AddNote
        text={text}
        language={language}
        jar={page.jar}
        frame={(into, form, hasRoute) => (
          <Screen heading={text.newIdea} paper={colorOf(me, into.id)} blank notice={notice} busy={busy} back={text.cancel} onBack={() => leave(into, hasRoute)}>
            {form}
          </Screen>
        )}
        onAdd={(note, into) => onAdd(note, () => showAdded(into))}
      />
    )
  }

  const note = 'id' in page ? notes.find(({ id }) => id === page.id) : undefined
  const jar = JARS.find(({ id }) => id === note?.jar) ?? page.jar
  const wall: Page = { at: 'jar', jar }
  const fromMap = ('fromMap' in page && page.fromMap) || undefined
  const detailOf = ({ id }: Note): Page => ({ at: 'note', jar, id, fromMap })
  const wayBack = (list: Page, label: string) => (fromMap ? { origin: { at: 'map' } as const, back: text.map } : { origin: list, back: label })

  const actionsOf = (listed: Note): RowActions => {
    const settle = (state: Outcome): RowAction => ({ shape: state, label: text.actions[state], leaves: true, onPick: () => onSettle(listed, state) })
    if (listed.state === 'binned') return { left: [settle('jar')] }
    if (listed.state === 'done') return { left: [{ ...settle('jar'), label: text.notDone }] }
    if (listed.state !== 'jar') return {}
    return { left: [settle('done')], right: [{ shape: 'pen', label: text.edit, onPick: () => go({ at: 'edit', jar, id: listed.id }) }, settle('binned')] }
  }

  if (note?.waiting) {
    const { origin, back: label } = wayBack(wall, text.jars[jar.id])
    const discard = () => {
      onDiscard(note.id)
      back(origin)
    }
    return (
      <Screen paper={colorOf(note.author, jar.id)} saved notice={notice} busy={busy} back={label} onBack={() => back(origin)}>
        <NoteSheet text={text} language={language} note={note} />
        <p className="hint">{note.waiting.refused ? explainRefusal(note.waiting.refused, text) : text.waiting}</p>
        <div className="outcomes">
          <button type="button" onClick={discard}>
            <Icon shape="binned" />
            {text.actions.binned}
          </button>
        </div>
      </Screen>
    )
  }

  if (note && page.at === 'photo' && note.photos.includes(page.photo)) {
    return (
      <Screen heading={text.photo(note.photos.indexOf(page.photo) + 1, note.photos.length)} notice={notice} busy={busy} back={text.back} onBack={() => back(detailOf(note))}>
        <FullPhoto text={text} note={note} photo={page.photo} onDelete={() => onDeletePhoto(note.id, page.photo, () => goBack(detailOf(note)))} />
      </Screen>
    )
  }

  if (note && (page.at === 'edit' || page.at === 'comment')) {
    const Form = page.at === 'edit' ? EditNote : EditComment
    const draft = `${page.at} ${note.id}`
    const cancel = (unsaved: boolean) => {
      if (unsaved && !confirm(text.reallyDiscardUnsaved)) return
      keepChange(draft)
      back(detailOf(note))
    }
    return (
      <Form
        key={note.id}
        text={text}
        language={language}
        jar={jar}
        note={note}
        draft={draft}
        frame={(into, form, unsaved) => (
          <Screen heading={page.at === 'comment' ? text.comment : note.match?.about?.title ? undefined : text.edit} paper={colorOf(note.author, into)} blank notice={notice} busy={busy} back={text.cancel} onBack={() => cancel(unsaved)}>
            {form}
          </Screen>
        )}
        onEdit={(change) =>
          onEdit(note.id, change, () => {
            keepChange(draft)
            goBack(detailOf(note))
          })
        }
      />
    )
  }

  if (note) {
    const { origin, back: label } = wayBack(
      note.state === 'open' ? { at: 'shelf' } : { at: note.state, jar },
      { open: text.toShelf, jar: text.jars[jar.id], ...text.lists }[note.state],
    )
    const open = (at: 'edit' | 'comment') => go({ at, jar, id: note.id, fromMap })
    return (
      <Screen paper={note.state === 'binned' ? undefined : colorOf(note.author, jar.id)} saved={note.state === 'jar' || note.state === 'done'} notice={notice} busy={busy} back={label} onBack={() => back(origin)} tool={(note.state === 'open' || note.state === 'jar') && <IconButton shape="pen" label={text.edit} onClick={() => open('edit')} />}>
        {note.state === 'open' && <Paper note={note} color={colorOf(note.author, jar.id)} />}
        <NoteDetail
          key={`${note.id} ${note.state}`}
          text={text}
          language={language}
          note={note}
          choosable={!openIn(jar)}
          onComment={() => open('comment')}
          onCheck={() => onEdit(note.id, {}, () => {})}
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
          onAgain={(copy) => onAdd(copy, () => goBack(origin))}
          onSettle={(next) =>
            onSettle(note, next, () => {
              if (next === 'done') setQuery('')
              else if (next !== 'open') goBack(origin)
            })
          }
        />
      </Screen>
    )
  }

  if (page.at === 'done' || page.at === 'binned') {
    const shown = notesIn(jar, page.at)
    return (
      <Screen notice={notice} busy={busy} back={text.jars[jar.id]} onBack={() => backToList('jar', jar)}>
        <h1>{text.lists[page.at]}</h1>
        <small>{page.at === 'binned' ? text.binLimit : text.count(shown.length)}</small>
        <Wall
          key={page.at}
          jar={jar}
          text={text}
          language={language}
          notes={shown}
          query={query}
          onQuery={setQuery}
          onOpen={(id) => go({ at: 'note', jar, id })}
          actionsOf={actionsOf}
          empty={<p>{text.nothingSettled[page.at]}</p>}
        />
      </Screen>
    )
  }

  return (
    <Screen notice={notice} busy={busy} back={text.toJar} onBack={() => back({ at: 'shelf' })}>
      <header>
        <div>
          <h1>{text.jars[jar.id]}</h1>
          <small>{text.count(inJar(jar).length)}</small>
        </div>
        <IconButton shape="add" label={text.newIdea} onClick={() => go({ at: 'add', jar, origin: wall })} />
      </header>
      <nav className="lists">
        <button type="button" className="quiet" onClick={() => browse('done', jar)}>
          {text.lists.done}
        </button>
        <button type="button" className="quiet" onClick={() => browse('binned', jar)}>
          {text.lists.binned}
        </button>
      </nav>
      <Wall
        key="jar"
        jar={jar}
        text={text}
        language={language}
        notes={inJar(jar)}
        query={query}
        onQuery={setQuery}
        onOpen={(id) => go({ at: 'note', jar, id })}
        actionsOf={actionsOf}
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

function Screen({ heading, shelf, paper, blank, saved, notice, busy, back, onBack, tool, children }: {
  heading?: string
  shelf?: boolean
  paper?: PaperColor
  blank?: boolean
  saved?: boolean
  notice: ReactNode
  busy: boolean
  back?: string
  onBack?: () => void
  tool?: ReactNode
  children: ReactNode
}) {
  const tapped = useRef<Element>(null)

  useEffect(() => {
    const control = tapped.current
    if (!busy || !control) return
    control.setAttribute('aria-busy', 'true')
    return () => control.removeAttribute('aria-busy')
  }, [busy])

  useLayoutEffect(() => {
    document.body.style.background = paper ? PAPERS[paper].fill : ''
    return () => {
      document.body.style.background = ''
    }
  }, [paper])

  return (
    <main
      className={['screen', shelf && 'shelf', paper && 'sheet', paper?.endsWith('dark') && 'dark', blank && 'blank', saved && 'saved'].filter(Boolean).join(' ')}
      inert={busy}
      style={paper && ({ '--page': PAPERS[paper].fill, '--ink': PAPERS[paper].ink } as CSSProperties)}
      onClickCapture={({ target }) => {
        tapped.current = (target as Element).closest('button, label')
      }}
    >
      {back && (
        <div className="top">
          <button type="button" className="back" onClick={onBack}>
            <Icon shape="back" />
            {back}
          </button>
          {tool}
        </div>
      )}
      {heading && <h1 className="unseen">{heading}</h1>}
      {notice}
      {children}
    </main>
  )
}

function Wall({ jar, text, language, notes, query, onQuery, onOpen, actionsOf, empty }: {
  jar: Jar
  text: Messages
  language: Language
  notes: Note[]
  query: string
  onQuery: (query: string) => void
  onOpen: (id: string) => void
  actionsOf: (note: Note) => RowActions
  empty: ReactNode
}) {
  const [filled, setFilled] = useState(notes.length > 0)
  if (notes.length && !filled) setFilled(true)
  if (!notes.length && !filled) return <div className="empty">{empty}</div>
  const found = notes.filter((note) => mentions(note, query.trim().toLowerCase()))
  const month = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' })
  return (
    <>
      <div className="search">
        <Icon shape="search" />
        <input type="search" aria-label={text.search} placeholder={text.search} value={query} onChange={(event) => onQuery(event.target.value)} />
      </div>
      <ul className="wall">
        <AnimatePresence initial={false} onExitComplete={() => setFilled(notes.length > 0)}>
          {found.map((note) => (
            <SwipeRow key={note.id} {...(note.waiting ? {} : actionsOf(note))}>
              <button type="button" onClick={() => onOpen(note.id)}>
                <span>
                  <b>{titleOf(note)}</b>
                  {note.match?.about && <small className="known">{[text.kinds[note.match.kind], note.match.about.year, note.match.about.people[0]].filter(Boolean).join(', ')}</small>}
                  {note.waiting && <small className="mark">{note.waiting.refused ? text.notAdded : text.waiting}</small>}
                  {note.unchecked && <small className="mark">{text.pleaseCheck}</small>}
                  {note.state === 'jar' && jar.matchSource && !note.match && !note.waiting && <small className="mark">{text.whichOne[jar.matchSource]}</small>}
                  <small>{settledOn(note, text, language) ?? `${firstName(note.author)}, ${month.format(new Date(note.createdAt))}`}</small>
                </span>
                {note.match?.about?.poster && <Cover kind={note.match.kind} poster={note.match.about.poster} lazy />}
              </button>
            </SwipeRow>
          ))}
        </AnimatePresence>
      </ul>
      {notes.length > 0 && !found.length && <p className="empty">{text.notFound}</p>}
    </>
  )
}

const NEXT_STATES: Record<State, State[]> = {
  open: ['done', 'jar', 'binned'],
  jar: ['open', 'done', 'binned'],
  binned: ['jar'],
  done: ['jar'],
}

function NoteDetail({ text, language, note, choosable, photos, onComment, onCheck, onAgain, onSettle }: {
  text: Messages
  language: Language
  note: Note
  choosable: boolean
  photos: ReactNode
  onComment: () => void
  onCheck: () => void
  onAgain: (copy: NewNote) => void
  onSettle: (next: State) => void
}) {
  const [copyId] = useState(() => crypto.randomUUID())
  return (
    <>
      <NoteSheet text={text} language={language} note={note}>
        {note.unchecked && (
          <section className="check" aria-label={text.pleaseCheck}>
            <p>
              <b>{text.pleaseCheck}</b>
              {text.filledIn}
            </p>
            <button type="button" onClick={onCheck}>
              {text.looksRight}
            </button>
          </section>
        )}
      </NoteSheet>
      {note.original && (
        <details className="edit original">
          <summary>
            {text.original}
            <Icon shape="more" />
          </summary>
          <p className="written">{note.original}</p>
        </details>
      )}
      {note.match?.about && <TitleFacts text={text} language={language} title={titleOf(note)} kind={note.match.kind} about={note.match.about} />}
      {!note.settledAt && note.match?.about && <StreamingOn text={text} language={language} streaming={note.match.about.streaming} checkedAt={note.match.checkedAt} />}
      {(note.place || note.route) && <MapOfNote text={text} language={language} title={titleOf(note)} place={note.place} route={note.route} />}
      {note.state === 'done' && photos}
      {note.state === 'done' && (
        <button type="button" className="quiet" onClick={onComment}>
          {note.comment ? text.editComment : text.addComment}
        </button>
      )}
      <div className="outcomes">
        {note.state === 'done' && (
          <button type="button" onClick={() => onAgain({ id: copyId, jar: note.jar, title: note.title, text: note.text, link: note.link, match: refOf(note), place: note.place ?? undefined, route: note.route ?? undefined })}>
            <Icon shape="again" />
            {text.again}
          </button>
        )}
        {NEXT_STATES[note.state].filter((next) => next !== 'open' || choosable).map((next) => (
          <button type="button" key={next} onClick={() => onSettle(next)}>
            <Icon shape={next} />
            {note.state === 'done' ? text.notDone : text.actions[next]}
          </button>
        ))}
      </div>
    </>
  )
}

function Paper({ note, color }: { note: Note; color: PaperColor }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const ready = usePaper()
  const { id } = note
  const title = titleOf(note)
  useLayoutEffect(() => {
    const sheet = canvas.current!
    const main = sheet.parentElement!
    if (!ready) return
    const draw = () => main.classList.toggle('painted', drawSheet(sheet, seedOf(id), color, title, { width: main.clientWidth, height: main.offsetHeight, fold: innerHeight }))
    draw()
    const watcher = new ResizeObserver(draw)
    watcher.observe(main)
    return () => watcher.disconnect()
  }, [id, title, color, ready])
  return <canvas className="sheet-paper" ref={canvas} aria-hidden="true" />
}

function NoteSheet({ text, language, note, children }: { text: Messages; language: Language; note: Note; children?: ReactNode }) {
  const address = webAddress(note.link)
  const title = useRef<HTMLHeadingElement>(null)
  const ready = usePaper()
  const fitted = note.state === 'open' && ready ? fitTitle(titleOf(note), { width: innerWidth, height: innerHeight, fold: innerHeight }) : undefined

  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  return (
    <article className="detail">
      <h1 ref={title} tabIndex={-1} aria-label={titleOf(note)} style={fitted && { fontSize: fitted.size }}>
        {fitted ? fitted.lines.map((line, i) => <span key={i}>{line}</span>) : titleOf(note)}
      </h1>
      {children}
      {note.text && <p className="written">{note.text}</p>}
      {note.link && <p>{address ? <a href={address} target="_blank" rel="noreferrer">{linkName(address, text)}</a> : note.link}</p>}
      {note.state === 'done' && note.comment && <p className="written">{note.comment}</p>}
      <small>{signature(note, language)}</small>
      {note.settledAt && <small>{settledOn(note, text, language)}</small>}
    </article>
  )
}

function AddNote({ text, language, jar: first, frame, onAdd }: { text: Messages; language: Language; jar: Jar; frame: (jar: Jar, form: ReactNode, hasRoute: boolean) => ReactNode; onAdd: (note: NewNote, into: Jar) => void }) {
  const [jar, setJar] = useState(first)
  const [routes, setRoutes] = useState<Partial<Record<Jar['id'], Route>>>({})
  const compose = useRef<HTMLDivElement>(null)
  const shown = useRef(first)

  useLayoutEffect(() => {
    if (shown.current === jar) return
    slideIn([...compose.current!.children].slice(1), JARS.indexOf(jar) > JARS.indexOf(shown.current) ? 'right' : 'left')
    shown.current = jar
  }, [jar])

  return frame(
    jar,
    <div className="compose" ref={compose}>
      <JarPick text={text} label={text.allJars} value={jar.id} onPick={setJar} />
      <NewSheet key={jar.id} text={text} language={language} jar={jar} route={routes[jar.id]} onRoute={(route) => setRoutes({ ...routes, [jar.id]: route })} onAdd={onAdd} />
    </div>,
    Boolean(routes[jar.id]),
  )
}

function NewSheet({ text, language, jar, route, onRoute, onAdd }: {
  text: Messages
  language: Language
  jar: Jar
  route?: Route
  onRoute: (route?: Route) => void
  onAdd: (note: NewNote, into: Jar) => void
}) {
  const [{ title, place, ...details }, setContent] = useState(() => draftOf(jar.id))
  const [placing, setPlacing] = useState(false)
  const [detailing, setDetailing] = useState(false)
  const [mapVersion, setMapVersion] = useState(0)
  const showsPlace = jar.places && Boolean(placing || place || (jar.routes && route))
  const showsDetails = jar.recipe || (jar.places && Boolean(detailing || details.text || details.link))
  const [refused, setRefused] = useState(false)
  const sent = useRef<{ id: string; content: string }>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  function write(change: Partial<Draft>) {
    const content = { title, place, ...details, ...change }
    setContent(content)
    keepDraft(jar.id, content)
  }

  function pickPlace(found: Place) {
    write({ place: found })
  }

  function changeRoute(change: NoteChange) {
    onRoute(change.route)
    if (change.place) write({ place: change.place })
    setMapVersion(mapVersion + 1)
  }

  function removePlace() {
    write({ place: undefined })
    setPlacing(false)
    setMapVersion(mapVersion + 1)
  }

  function put(match?: TitleRef) {
    if (!title.trim()) {
      setRefused(true)
      field.current?.focus()
      return
    }
    const note = {
      jar: jar.id,
      title,
      match,
      ...((jar.recipe || jar.places) && details),
      ...(jar.places && place && { place: { ...place, name: place.name.trim() || title } }),
      ...(jar.routes && { route }),
    }
    const content = JSON.stringify(note)
    const id = sent.current?.content === content ? sent.current.id : crypto.randomUUID()
    sent.current = { id, content }
    onAdd({ id, ...note }, jar)
  }

  return (
    <>
      {text.jarHints[jar.id] && <p className="hint">{text.jarHints[jar.id]}</p>}
      <div className="writing">
        <textarea ref={field} autoFocus style={roomFor(title)} aria-label={text.idea} placeholder={text.writeIdea} value={title} onChange={(event) => write({ title: event.target.value })} />
        {refused && !title.trim() && <p role="alert">{text.nothingWritten}</p>}
      </div>
      {jar.matchSource && <Matches text={text} language={language} source={jar.matchSource} typed={title} onPick={put} />}
      {showsPlace && (
        <section className="placing">
          <PlaceFields key={mapVersion} text={text} language={language} title={title} start={title.trim()} place={place} route={jar.routes && route} onPlace={(chosen) => write({ place: chosen })} />
        </section>
      )}
      {showsDetails && (
        <DetailFields
          text={text}
          jar={jar}
          details={details}
          onChange={(change) => {
            setDetailing(true)
            write(change)
          }}
        />
      )}
      {jar.places && (
        <div className="extras">
          <button type="button" onClick={showsPlace ? removePlace : () => setPlacing(true)}>
            {showsPlace ? text.removePlace : text.addPlace}
          </button>
          {!showsDetails && (
            <button type="button" onClick={() => setDetailing(true)}>
              {text.details}
            </button>
          )}
          {jar.routes && <RouteFile text={text} title={title.trim()} place={place} route={route} onEdit={changeRoute} />}
        </div>
      )}
      {(!jar.matchSource || title.trim()) && (
        <button type="button" className={jar.matchSource ? 'plain' : 'primary'} onClick={() => put()}>
          {jar.matchSource ? text.saveAsTyped : text.save}
        </button>
      )}
      {jar.places && !showsPlace && <FoundPlaces text={text} language={language} typed={title} unavailable={text.matchesUnavailable} onPick={pickPlace} />}
    </>
  )
}

const roomFor = (title: string) => ({ '--longest-word': Math.max(1, ...title.split(/[\s-]+/).map(({ length }) => length)) }) as CSSProperties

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

type EditProps = { text: Messages; language: Language; jar: Jar; note: Note; draft: string; frame: (into: Jar['id'], form: ReactNode, unsaved: boolean) => ReactNode; onEdit: (change: NoteChange) => void }

function changedIn(before: Note, change: NoteChange): NoteChange {
  return Object.fromEntries(Object.entries(change).filter(([field, value]) => value !== undefined && JSON.stringify(value) !== JSON.stringify(before[field as keyof Note])))
}

function useChange(before: Note, draft: string) {
  const [restored] = useState(() => {
    const { jar, ...change } = changeOf(draft)
    return changedIn(before, before.state === 'jar' ? { jar, ...change } : change)
  })
  const [change, setChange] = useState(restored)
  const write = (next: NoteChange) => {
    setChange(next)
    keepChange(draft, changedIn(before, next))
  }
  return { change, write, isRestored: Object.keys(restored).length > 0, unsaved: Object.keys(changedIn(before, change)).length > 0 }
}

function EditNote({ text, language, jar, note, draft, frame, onEdit }: EditProps) {
  const [before] = useState(note)
  const { change, write: setChange, isRestored, unsaved } = useChange(before, draft)
  const [changing, setChanging] = useState<'place' | 'match' | undefined>(change.place && 'place')
  const [mapVersion, setMapVersion] = useState(0)
  const [refused, setRefused] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const now = { ...before, ...change }
  const place = (!change.noPlace && now.place) || undefined
  const route = (!change.noRoute && now.route) || undefined
  const staying = now.jar === jar.id

  function move(id: Jar['id']) {
    setChanging(undefined)
    setChange({ ...change, jar: id, place: undefined, noPlace: undefined, route: undefined, noRoute: undefined })
  }

  function changeRoute(chosen: NoteChange) {
    if (chosen.noRoute && !confirm(text.reallyRemoveRoute)) return
    setChange({ ...change, route: undefined, noRoute: undefined, ...(chosen.noRoute && !before.route ? {} : chosen), ...(chosen.place && { noPlace: undefined }) })
    setMapVersion(mapVersion + 1)
    setChanging(place || chosen.place ? 'place' : undefined)
  }

  function removePlace() {
    setChange({ ...change, place: undefined, noPlace: before.place ? true : undefined })
    setChanging(undefined)
  }

  function save(match?: TitleRef) {
    if (!now.title.trim()) {
      setRefused(true)
      field.current?.focus()
      return
    }
    const target = JARS.find(({ id }) => id === change.jar)
    if (target && !target.places && (note.place || note.route) && !confirm(text.losesOnMove)) return
    onEdit({
      ...(before.versions && ('title' in change || 'text' in change) && { title: now.title, text: now.text }),
      ...change,
      ...(change.place && { place: { ...change.place, name: change.place.name.trim() || now.title } }),
      ...(match && { match }),
    })
  }

  return frame(
    now.jar,
    <>
      {isRestored && <p className="hint">{text.unsavedBack}</p>}
      {note.match?.about?.title ? (
        <h1>{note.match.about.title}</h1>
      ) : (
        <div className="writing">
          <textarea ref={field} style={roomFor(now.title)} aria-label={text.idea} value={now.title} onChange={(event) => setChange({ ...change, title: event.target.value })} />
          {refused && !now.title.trim() && <p role="alert">{text.nothingWritten}</p>}
        </div>
      )}
      {note.state === 'jar' && <JarPick text={text} label={text.jar} value={now.jar} onPick={({ id }) => move(id)} />}
      <DetailFields text={text} jar={jar} details={now} onChange={(added) => setChange({ ...change, ...added })} />
      {changing === 'place' && (
        <section className="placing">
          <PlaceFields key={mapVersion} text={text} language={language} title={now.title} place={place} route={route} onPlace={(chosen) => setChange({ ...change, place: chosen, noPlace: undefined })} />
        </section>
      )}
      {changing === 'match' && jar.matchSource && <SearchMatch text={text} language={language} source={jar.matchSource} title={now.title} onPick={save} />}
      {staying && (
        <div className="extras">
          {jar.matchSource && changing !== 'match' && (
            <button type="button" onClick={() => setChanging('match')}>
              {note.match ? text.otherMatch : text.whichOne[jar.matchSource]}
            </button>
          )}
          {jar.places && changing !== 'place' && (
            <button type="button" onClick={() => setChanging('place')}>
              {place ? text.changePlace : text.addPlace}
            </button>
          )}
          {place && (
            <button type="button" onClick={removePlace}>
              {text.removePlace}
            </button>
          )}
          {jar.routes && <RouteFile text={text} title={now.title} place={place} route={route} onEdit={changeRoute} />}
        </div>
      )}
      <button type="button" className="primary" onClick={() => save()}>
        {text.save}
      </button>
    </>,
    unsaved,
  )
}

function EditComment({ text, jar, note, draft, frame, onEdit }: EditProps) {
  const [before] = useState(note)
  const { change, write, isRestored, unsaved } = useChange(before, draft)
  const { comment = before.comment } = change
  return frame(
    jar.id,
    <>
      {isRestored && <p className="hint">{text.unsavedBack}</p>}
      <label>
        {text.comment}
        <textarea rows={6} autoFocus value={comment} onChange={(event) => write({ comment: event.target.value })} />
      </label>
      <button type="button" className="primary" onClick={() => onEdit({ comment })}>
        {text.save}
      </button>
    </>,
    unsaved,
  )
}

function SearchMatch({ text, language, source, title, onPick }: { text: Messages; language: Language; source: NonNullable<Jar['matchSource']>; title: string; onPick: (match: TitleRef) => void }) {
  const [typed, setTyped] = useState(title)
  return (
    <>
      <input type="search" aria-label={text.search} value={typed} onChange={(event) => setTyped(event.target.value)} />
      <Matches text={text} language={language} source={source} typed={typed} onPick={onPick} />
    </>
  )
}
