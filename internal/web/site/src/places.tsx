import { useEffect, useRef, useState } from 'react'
import { findPlaces, type FoundPlace, type Note, type NoteChange, type Place } from './api.ts'
import type { ShownMap } from './map.ts'
import type { Language, Messages } from './messages.ts'

const TYPING_PAUSE_MS = 300
const APPLE_MAPS = 'https://maps.apple.com/place?'
const GOOGLE_MAPS = 'https://www.google.com/maps/search/?'

function PlaceMap({ text, language, place, onPin }: {
  text: Messages
  language: Language
  place?: Place
  onPin?: (latitude: number, longitude: number) => void
}) {
  const frame = useRef<HTMLDivElement>(null)
  const map = useRef<ShownMap>(null)
  const latest = useRef({ place, onPin })
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    latest.current = { place, onPin }
    if (place) map.current?.pin(place)
  })

  useEffect(() => {
    let left = false
    const onFail = () => {
      if (!left) setFailed(true)
    }
    import('./map.ts')
      .then(({ showMap }) => {
        if (left) return
        const { place: first, onPin: pinnable } = latest.current
        map.current = showMap(frame.current!, {
          text,
          language,
          place: first,
          onPin: pinnable && ((latitude, longitude) => latest.current.onPin?.(latitude, longitude)),
          onFail,
        })
      })
      .catch(onFail)
    return () => {
      left = true
      map.current?.remove()
      map.current = null
    }
  }, [text, language])

  return (
    <>
      <div className="map" ref={frame} hidden={failed} />
      {failed && <p className="hint">{text.mapUnavailable}</p>}
    </>
  )
}

export function PlaceOfNote({ text, language, title, place }: { text: Messages; language: Language; title: string; place: Place }) {
  const position = `${place.latitude},${place.longitude}`
  const apple = new URLSearchParams({ coordinate: position, name: place.name || title })
  const google = new URLSearchParams({ api: '1', query: position })
  return (
    <section className="place">
      {place.name && <p>{place.name}</p>}
      <PlaceMap text={text} language={language} place={place} />
      <nav>
        <a href={APPLE_MAPS + apple} target="_blank" rel="noreferrer">
          Apple Maps
        </a>
        <a href={GOOGLE_MAPS + google} target="_blank" rel="noreferrer">
          Google Maps
        </a>
      </nav>
    </section>
  )
}

export function EditPlace({ text, language, note, onEdit }: { text: Messages; language: Language; note: Note; onEdit: (change: NoteChange) => void }) {
  const [typed, setTyped] = useState(note.place?.name || note.title)
  const [place, setPlace] = useState(note.place ?? undefined)
  return (
    <>
      <h1>{text.place}</h1>
      <input type="search" aria-label={text.searchPlace} value={typed} onChange={(event) => setTyped(event.target.value)} />
      <FoundPlaces text={text} language={language} typed={typed} onPick={setPlace} />
      <p className="hint">{place?.name || text.pinHint}</p>
      <PlaceMap
        text={text}
        language={language}
        place={place}
        onPin={(latitude, longitude) => setPlace((current) => ({ name: current?.name ?? typed.trim(), latitude, longitude }))}
      />
      {place && (
        <button type="button" className="primary" onClick={() => onEdit({ place })}>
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

function FoundPlaces({ text, language, typed, onPick }: { text: Messages; language: Language; typed: string; onPick: (place: Place) => void }) {
  const [answer, setAnswer] = useState<{ query: string; found?: FoundPlace[] }>()
  const query = typed.trim()

  useEffect(() => {
    if (!query) return
    const search = new AbortController()
    const show = (found?: FoundPlace[]) => {
      if (!search.signal.aborted) setAnswer({ query, found })
    }
    const pause = setTimeout(() => findPlaces(query, language, search.signal).then(show, () => show()), TYPING_PAUSE_MS)
    return () => {
      clearTimeout(pause)
      search.abort()
    }
  }, [query, language])

  if (!query || !answer) return
  if (!answer.found) return <p className="hint">{text.placesUnavailable}</p>
  if (!answer.found.length) return answer.query === query && <p className="hint">{text.noPlace}</p>
  return (
    <ul className="places">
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
