import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { isOnMap, titleOf, type Note } from './api.ts'
import { Bowl } from './Bowl.tsx'
import { seedOf } from './crumple.ts'
import { Otter } from './Otter.tsx'
import { Icon, IconButton } from './Icon.tsx'
import { JARS, type Jar } from './jars.ts'
import type { Messages } from './messages.ts'
import type { PaperColor } from './paper.ts'
import { bowlOf, MOST_BALLS } from './pile.ts'
import type { Pull } from './pull.ts'

const BEFORE_LAYOUT = { width: 393, height: 600 }
let lastArea = BEFORE_LAYOUT

type Props = {
  text: Messages
  loaded: boolean
  offline?: string
  outdated: boolean
  notes: Note[]
  colorOf: (author: string, jar: Jar['id']) => PaperColor
  front: Jar
  streamingOnly: boolean
  onRetry: () => void
  onFront: (jar: Jar) => void
  onStreamingOnly: (only: boolean) => void
  onDraw: (jar: Jar, streamingOnly: boolean, folded?: Note, author?: string) => Promise<Note | undefined>
  onDrawEnd: () => void
  onOpened: (note: Note) => void
  onNote: (jar: Jar, id: string, unfolded?: boolean) => void
  onList: (jar: Jar) => void
  onAdd: (toList?: boolean) => void
  onAllJars: () => void
  waitingShares: number
  onWaiting: () => void
  onMap: () => void
  otter?: boolean
  onAccount: () => void
}

function moveNames(track: HTMLElement, at: number) {
  const [left, right] = [Math.floor(at), Math.ceil(at)].map((i) => (track.children[Math.max(0, Math.min(JARS.length - 1, i))] as HTMLElement).offsetLeft)
  track.style.transform = `translateX(${-(left + (right - left) * (at - Math.floor(at)))}px)`
}

export function Shelf({ text, loaded, offline, outdated, notes, colorOf, front, streamingOnly, onRetry, onFront, onStreamingOnly, onDraw, onDrawEnd, onOpened, onNote, onList, onAdd, onAllJars, waitingShares, onWaiting, onMap, otter, onAccount }: Props) {
  const [out, setOut] = useState(false)
  const [arrivedAt] = useState(front)
  const [area, setArea] = useState(lastArea)
  const pull = useRef<Pull>(null)
  const drawn = useRef<Note>(undefined)
  const row = useRef<HTMLDivElement>(null)
  const names = useRef<HTMLDivElement>(null)
  const placedFor = useRef(0)
  const size = bowlOf(area.width, area.height)

  const stateOf = (jar: Jar) => {
    const held = notes.filter((note) => note.jar === jar.id && note.state === 'jar')
    const open = notes.find((note) => note.jar === jar.id && note.state === 'open')
    const folded = open?.folded ? open : undefined
    const drawable = !open && held.some((note) => !note.waiting)
    return { held, open, folded, drawable, offersDraw: Boolean(folded || drawable) }
  }
  const { held, open, folded, drawable, offersDraw } = stateOf(front)
  const limited = drawable && front.matchSource === 'titles'
  const middle = offersDraw ? 'hand' : open ? 'open' : loaded && !held.length ? 'first' : undefined
  const [shown, setShown] = useState({ middle, pops: false })
  if (middle !== shown.middle) setShown({ middle, pops: shown.pops || front !== arrivedAt })

  useLayoutEffect(() => {
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = row.current!
      if (width !== lastArea.width || height !== lastArea.height) lastArea = { width: width || BEFORE_LAYOUT.width, height: height || BEFORE_LAYOUT.height }
      setArea(lastArea)
    }
    measure()
    addEventListener('resize', measure)
    return () => removeEventListener('resize', measure)
  }, [offline])

  useLayoutEffect(() => {
    const at = JARS.indexOf(front)
    if (placedFor.current !== size.panel || Math.round(row.current!.scrollLeft / size.panel) !== at) row.current!.scrollLeft = at * size.panel
    placedFor.current = size.panel
    moveNames(names.current!, row.current!.scrollLeft / size.panel)
  }, [front, size.panel])

  const hooksFor = (jar: Jar) => ({
    draw: async (author?: string) => {
      const note = await onDraw(jar, streamingOnly && jar.matchSource === 'titles', folded, author)
      drawn.current = note
      if (!pull.current && note) onDrawEnd()
      return note && { id: note.id, title: titleOf(note), color: colorOf(note.author, jar.id) }
    },
    onOut: (now: boolean) => {
      setOut(now)
      if (now || !drawn.current) return
      drawn.current = undefined
      onDrawEnd()
    },
    onOpened: () => {
      const note = drawn.current
      if (!note) return
      onOpened(note)
      onNote(jar, note.id, true)
    },
  })

  return (
    <>
      <header>
        <h1>Crinkle</h1>
        <nav>
          {waitingShares > 0 && <IconButton shape="tray" label={text.waitingCount(waitingShares)} count={waitingShares} onClick={onWaiting} />}
          {notes.some(isOnMap) && <IconButton shape="map" label={text.map} onClick={onMap} />}
          {otter ? (
            <button type="button" className="icon-button" aria-label={text.account} onClick={onAccount}>
              <Otter />
            </button>
          ) : (
            <IconButton shape="person" label={text.account} onClick={onAccount} />
          )}
        </nav>
      </header>
      <div className="names" role="group" aria-label={text.allJars}>
        <div ref={names}>
          {JARS.map((jar) => (
            <button type="button" key={jar.id} tabIndex={jar === front ? 0 : -1} aria-pressed={jar === front} onClick={() => (jar === front ? onAllJars() : onFront(jar))}>
              {text.jars[jar.id]}
            </button>
          ))}
        </div>
      </div>
      <div className="status">
        <small>{!loaded ? text.notLoaded : folded ? text.drawnForYou : text.count(held.length)}</small>
        {text.jarHints[front.id] && <small>{text.jarHints[front.id]}</small>}
        {limited && (
          <label>
            <input type="checkbox" role="switch" checked={streamingOnly} onChange={(event) => onStreamingOnly(event.target.checked)} />
            <Icon shape="streaming" />
            <span>{text.streamingOnly}</span>
          </label>
        )}
      </div>
      {offline && (
        <div className="offline">
          <p>{offline}</p>
          <button type="button" className="quiet" onClick={onRetry}>
            {text.retry}
          </button>
        </div>
      )}
      {outdated && (
        <button type="button" className="outdated" onClick={onRetry}>
          <small>{text.outdated}</small>
          {text.retry}
        </button>
      )}
      <div
        className="swipe"
        style={{ '--panel': `${size.panel}px` } as CSSProperties}
        ref={row}
        onScroll={() => {
          moveNames(names.current!, row.current!.scrollLeft / size.panel)
          onFront(JARS[Math.round(row.current!.scrollLeft / size.panel)] ?? front)
        }}
      >
        {JARS.map((jar) => {
          const each = stateOf(jar)
          const looks = [...each.held, ...(each.folded ? [each.folded] : [])]
            .sort((a, b) => seedOf(a.id) - seedOf(b.id))
            .slice(0, MOST_BALLS)
            .map(({ id, author }) => ({ id, author, color: colorOf(author, jar.id) }))
          return (
            <section key={jar.id} inert={jar !== front}>
              <h2 className="unseen">{text.jars[jar.id]}</h2>
              <Bowl looks={looks} size={size} front={jar === front} hooks={jar === front && each.offersDraw ? hooksFor(jar) : undefined} pullRef={pull} />
            </section>
          )
        })}
      </div>
      <div className={out ? 'bar out' : shown.pops ? 'bar swiped' : 'bar'}>
        {!out && <IconButton shape="list" label={text.seeAll} onClick={() => onList(front)} />}
        <div>
          {out && <p role="status">{text.pullApart}</p>}
          {out ? (
            <button type="button" className="primary" onClick={() => pull.current?.openAny()}>
              {text.unfold}
            </button>
          ) : middle === 'hand' ? (
            <button key="hand" type="button" className="hand" aria-label={folded ? text.unfold : text.drawAny} onClick={() => pull.current?.openAny()}>
              <Icon shape="open" />
            </button>
          ) : middle === 'open' && open ? (
            <button key="open" type="button" className="primary" onClick={() => onNote(front, open.id)}>
              {text.openNote}
            </button>
          ) : (
            middle === 'first' && (
              <button key="first" type="button" className="primary" onClick={() => onAdd(true)}>
                {text.firstNote}
              </button>
            )
          )}
        </div>
        {!out && <IconButton shape="add" label={text.newIdea} onClick={() => onAdd()} />}
      </div>
    </>
  )
}
