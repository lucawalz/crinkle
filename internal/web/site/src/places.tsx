import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { findPlaces, isOnMap, locatePlace, titleOf, type Note, type NoteChange, type Place, type Position, type Route } from './api.ts'
import Skeleton from 'react-loading-skeleton'
import { JARS, TYPING_PAUSES_MS, type Jar } from './jars.ts'
import type { View } from './map.ts'
import type { Language, Messages } from './messages.ts'
import { ExportRoute } from './route.tsx'
import { useSearch } from './search.ts'

const EXPECTED_PLACES = 3
const APPLE_MAPS = 'https://maps.apple.com/place?'
const GOOGLE_MAPS = 'https://www.google.com/maps/search/?'

type OpenMap<Shown> = (maps: typeof import('./map.ts'), container: HTMLElement, onFail: () => void) => Shown

function useMap<Shown extends { remove: () => void }>(open: OpenMap<Shown>) {
  const frame = useRef<HTMLDivElement>(null)
  const map = useRef<Shown>(null)
  const latest = useRef(open)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    latest.current = open
  })

  useEffect(() => {
    let left = false
    const onFail = () => {
      if (!left) setFailed(true)
    }
    import('./map.ts')
      .then((maps) => {
        if (!left) map.current = latest.current(maps, frame.current!, onFail)
      })
      .catch(onFail)
    return () => {
      left = true
      map.current?.remove()
      map.current = null
    }
  }, [])

  return { frame, map, failed }
}

function MapFrame({ text, frame, failed, large }: { text: Messages; frame: RefObject<HTMLDivElement | null>; failed: boolean; large?: boolean }) {
  return (
    <>
      <div className={large ? 'map large' : 'map'} ref={frame} hidden={failed} />
      {failed && <p className="hint">{text.mapUnavailable}</p>}
    </>
  )
}

function PlaceMap({ text, language, place, route, onPin }: {
  text: Messages
  language: Language
  place?: Position
  route?: Route
  onPin?: (at: Position) => void
}) {
  const { latitude, longitude } = place ?? {}
  const latestPin = useRef(onPin)
  const pin = onPin && ((at: Position) => latestPin.current?.(at))
  const { frame, map, failed } = useMap((maps, container, onFail) => maps.showMap(container, { text, language, place, route, onPin: pin, onFail }))

  useEffect(() => {
    latestPin.current = onPin
  })

  useEffect(() => {
    if (latitude !== undefined && longitude !== undefined) map.current?.pin({ latitude, longitude })
  }, [map, latitude, longitude])

  return <MapFrame text={text} frame={frame} failed={failed} />
}

export type MapSettings = { hidden: Jar['id'][]; view?: View }

export function BigMap({ text, language, notes, settings, onSettings, onOpen }: {
  text: Messages
  language: Language
  notes: Note[]
  settings: MapSettings
  onSettings: (change: Partial<MapSettings>) => void
  onOpen: (note: Note) => void
}) {
  const { hidden } = settings
  const [chosen, setChosen] = useState<string[]>([])
  const shown = notes.filter((note) => isOnMap(note) && !hidden.includes(note.jar))
  const pins = shown.map(({ id, jar, state, place }) => ({ id, jar, visited: state === 'done', latitude: place!.latitude, longitude: place!.longitude }))
  const content = JSON.stringify(pins)
  const stack = shown.filter(({ id }) => chosen.includes(id))
  const list = useRef<HTMLUListElement>(null)
  const select = useRef<(ids: string[]) => void>(undefined)
  const { frame, map, failed } = useMap((maps, container, onFail) =>
    maps.showPlaces(container, {
      text,
      language,
      pins,
      view: settings.view,
      onMove: (view) => onSettings({ view }),
      onSelect: (ids) => select.current?.(ids),
      onFail,
    }),
  )

  useEffect(() => {
    if (chosen.length) list.current?.scrollIntoView({ block: 'nearest' })
  }, [chosen])

  useEffect(() => {
    select.current = (ids) => {
      const [only, ...others] = shown.filter(({ id }) => ids.includes(id))
      if (only && !others.length) onOpen(only)
      else setChosen(ids)
    }
  })

  useEffect(() => {
    map.current?.show(JSON.parse(content))
  }, [map, content])

  return (
    <>
      <h1>{text.map}</h1>
      <div className="filter" role="group" aria-label={text.allJars}>
        {JARS.filter(({ places }) => places).map(({ id, papers }) => (
          <button
            type="button"
            key={id}
            aria-pressed={!hidden.includes(id)}
            style={{ '--jar': papers.light.fill } as CSSProperties}
            onClick={() => onSettings({ hidden: hidden.includes(id) ? hidden.filter((each) => each !== id) : [...hidden, id] })}
          >
            {text.jars[id]}
          </button>
        ))}
      </div>
      <MapFrame text={text} frame={frame} failed={failed} large />
      <p className="hint">{text.visitedMark}</p>
      {stack.length > 0 && (
        <ul className="places" ref={list}>
          {stack.map((note) => (
            <li key={note.id}>
              <button type="button" onClick={() => onOpen(note)}>
                <b>{titleOf(note)}</b>
                <small>{[text.jars[note.jar], note.state === 'done' && text.actions.done].filter(Boolean).join(', ')}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export function MapOfNote({ text, language, title, place, route }: { text: Messages; language: Language; title: string; place: Place | null; route: Route | null }) {
  return (
    <section className="place">
      {place && !place.googleId && <p>{place.name}</p>}
      <PlaceMap key={JSON.stringify([place, route])} text={text} language={language} place={place ?? undefined} route={route ?? undefined} />
      {place && <MapButtons place={place} title={title} />}
      {route && <ExportRoute text={text} title={title} route={route} />}
    </section>
  )
}

function MapButtons({ place, title }: { place: Place; title: string }) {
  const position = `${place.latitude},${place.longitude}`
  const apple = `coordinate=${position}&name=${encodeURIComponent(place.googleId ? title : place.name)}`
  const google = new URLSearchParams({ api: '1', query: position, ...(place.googleId && { query_place_id: place.googleId }) })
  return (
    <nav>
      <a href={APPLE_MAPS + apple} target="_blank" rel="noreferrer">
        Apple Maps
      </a>
      <a href={GOOGLE_MAPS + google} target="_blank" rel="noreferrer">
        Google Maps
      </a>
    </nav>
  )
}

export function PlaceFields({ text, language, title, start = '', place, route, onPlace }: {
  text: Messages
  language: Language
  title: string
  start?: string
  place?: Place
  route?: Route
  onPlace: (place: Place) => void
}) {
  const [name, setName] = useState(place?.name ?? start)
  const [typed, setTyped] = useState(place ? '' : start)
  const [query, setQuery] = useState(typed)

  function type(value: string) {
    setTyped(value)
    setQuery(value)
    setName(value)
    if (place && !place.googleId) onPlace({ ...place, name: value })
  }

  function pick(found: Place) {
    setQuery('')
    setName('')
    onPlace(found)
  }

  return (
    <>
      <input type="search" aria-label={text.searchPlace} placeholder={text.searchPlace} value={typed} onChange={(event) => type(event.target.value)} />
      <FoundPlaces text={text} language={language} typed={query} unavailable={text.placesUnavailable} onPick={pick} onPinInstead={() => setQuery('')}>
        <p className="hint">{place ? name.trim() || title : text.pinHint}</p>
        <PlaceMap text={text} language={language} place={place} route={route} onPin={(position) => onPlace({ name, ...position })} />
      </FoundPlaces>
    </>
  )
}

export function EditPlace({ text, language, note, onEdit }: { text: Messages; language: Language; note: Note; onEdit: (change: NoteChange) => void }) {
  const [place, setPlace] = useState(note.place ?? undefined)
  return (
    <>
      <h1>{text.place}</h1>
      <PlaceFields text={text} language={language} title={note.title} place={place} onPlace={setPlace} />
      {place && (
        <button type="button" className="primary" onClick={() => onEdit({ place: { ...place, name: place.name.trim() || note.title } })}>
          {text.save}
        </button>
      )}
      {note.place && (
        <button type="button" className="quiet" onClick={() => onEdit({ noPlace: true })}>
          {text.removePlace}
        </button>
      )}
    </>
  )
}

export function FoundPlaces({ text, language, typed, unavailable, onPick, onPinInstead, children }: {
  text: Messages
  language: Language
  typed: string
  unavailable: string
  onPick: (place: Place) => void
  onPinInstead?: () => void
  children?: ReactNode
}) {
  const search = useCallback((query: string, cancel: AbortSignal) => findPlaces(query, language, cancel), [language])
  const answer = useSearch(typed, search, TYPING_PAUSES_MS.places)
  const locating = useRef<AbortController>(null)
  const [failedFor, setFailedFor] = useState<string>()
  const waits = answer?.searching && !answer.found?.length
  const failed = answer && !waits && (!answer.found || failedFor === typed)

  useEffect(() => () => locating.current?.abort(), [typed])

  async function pick(id: string) {
    locating.current?.abort()
    const running = new AbortController()
    locating.current = running
    try {
      const at = await locatePlace(id, running.signal)
      if (!running.signal.aborted) onPick({ name: '', ...at })
    } catch {
      if (!running.signal.aborted) setFailedFor(typed)
    }
  }

  if (waits)
    return (
      <ul className="places skeleton" aria-busy="true" aria-label={text.searchPlace}>
        {Array.from({ length: EXPECTED_PLACES }, (_, i) => (
          <li key={i}>
            <Skeleton width="70%" />
            <Skeleton width="45%" />
          </li>
        ))}
      </ul>
    )
  if (answer?.found?.length && !failed)
    return (
      <>
        <ul className="places" aria-busy={answer.searching}>
          {answer.found.map(({ id, name, area }) => (
            <li key={id}>
              <button type="button" onClick={() => pick(id)}>
                <b>{name}</b>
                <small>{area}</small>
              </button>
            </li>
          ))}
        </ul>
        <p className="hint" translate="no">
          Google Maps
        </p>
        {onPinInstead && (
          <button type="button" className="quiet" onClick={onPinInstead}>
            {text.pinInstead}
          </button>
        )}
      </>
    )
  return (
    <>
      {answer && <p className="hint">{failed ? unavailable : text.noPlace}</p>}
      {children}
    </>
  )
}
