import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { findPlaces, isOnMap, titleOf, type Note, type NoteChange, type Place, type Position, type Route } from './api.ts'
import { JARS, TYPING_PAUSES_MS, type Jar } from './jars.ts'
import type { View } from './map.ts'
import type { Language, Messages } from './messages.ts'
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
  const { frame, map, failed } = useMap((maps, container, onFail) => maps.showMap(container, { text, language, place, route, onPin, onFail }))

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

export function MapOfNote({ text, language, place, route }: { text: Messages; language: Language; place: Place | null; route: Route | null }) {
  return (
    <section className="place">
      {place && <p>{place.name}</p>}
      <PlaceMap key={JSON.stringify([place, route])} text={text} language={language} place={place ?? undefined} route={route ?? undefined} />
      {place && <MapButtons place={place} />}
    </section>
  )
}

function MapButtons({ place }: { place: Place }) {
  const position = `${place.latitude},${place.longitude}`
  const apple = `coordinate=${position}&name=${encodeURIComponent(place.name)}`
  const google = new URLSearchParams({ api: '1', query: position })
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

export function EditPlace({ text, language, note, onEdit }: { text: Messages; language: Language; note: Note; onEdit: (change: NoteChange) => void }) {
  const [typed, setTyped] = useState('')
  const [name, setName] = useState(note.place?.name ?? '')
  const [position, setPosition] = useState<Position | undefined>(note.place ?? undefined)
  const shownName = name.trim() || note.title

  function type(value: string) {
    setTyped(value)
    setName(value)
  }

  function pick({ name: found, latitude, longitude }: Place) {
    setName(found)
    setPosition({ latitude, longitude })
  }

  return (
    <>
      <h1>{text.place}</h1>
      <input type="search" aria-label={text.searchPlace} placeholder={text.searchPlace} value={typed} onChange={(event) => type(event.target.value)} />
      <FoundPlaces text={text} language={language} typed={typed} unavailable={text.placesUnavailable} onPick={pick} />
      <p className="hint">{position ? shownName : text.pinHint}</p>
      <PlaceMap text={text} language={language} place={position} onPin={setPosition} />
      {position && (
        <button type="button" className="primary" onClick={() => onEdit({ place: { name: shownName, latitude: position.latitude, longitude: position.longitude } })}>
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

export function FoundPlaces({ text, language, typed, unavailable, onPick }: { text: Messages; language: Language; typed: string; unavailable: string; onPick: (place: Place) => void }) {
  const search = useCallback((query: string, cancel: AbortSignal) => findPlaces(query, language, cancel), [language])
  const answer = useSearch(typed, search, TYPING_PAUSES_MS.places)

  if (!answer) return
  if (answer.searching && !answer.found?.length)
    return (
      <ul className="places skeleton" aria-busy="true" aria-label={text.searchPlace}>
        {Array.from({ length: EXPECTED_PLACES }, (_, i) => (
          <li key={i}>
            <b />
            <small />
          </li>
        ))}
      </ul>
    )
  if (!answer.found) return <p className="hint">{unavailable}</p>
  if (!answer.found.length) return <p className="hint">{text.noPlace}</p>
  return (
    <ul className="places" aria-busy={answer.searching}>
      {answer.found.map(({ name, latitude, longitude, town, country }) => (
        <li key={`${name} ${latitude} ${longitude}`}>
          <button type="button" onClick={() => onPick({ name, latitude, longitude })}>
            <b>{name}</b>
            <small>{[town, country].filter(Boolean).join(', ')}</small>
          </button>
        </li>
      ))}
    </ul>
  )
}
