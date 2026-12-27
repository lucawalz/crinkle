import { useCallback, useEffect, useRef, useState } from 'react'
import { findPlaces, type Note, type NoteChange, type Place, type Position } from './api.ts'
import { TYPING_PAUSES_MS } from './jars.ts'
import type { ShownMap } from './map.ts'
import type { Language, Messages } from './messages.ts'
import { useSearch } from './search.ts'

const APPLE_MAPS = 'https://maps.apple.com/place?'
const GOOGLE_MAPS = 'https://www.google.com/maps/search/?'

function PlaceMap({ text, language, place, onPin }: {
  text: Messages
  language: Language
  place?: Position
  onPin?: (at: Position) => void
}) {
  const frame = useRef<HTMLDivElement>(null)
  const map = useRef<ShownMap>(null)
  const latest = useRef({ place, onPin })
  const { latitude, longitude } = place ?? {}
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    latest.current = { place, onPin }
  })

  useEffect(() => {
    if (latitude !== undefined && longitude !== undefined) map.current?.pin({ latitude, longitude })
  }, [latitude, longitude])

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
          onPin: pinnable && ((at) => latest.current.onPin?.(at)),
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

export function PlaceOfNote({ text, language, place }: { text: Messages; language: Language; place: Place }) {
  const position = `${place.latitude},${place.longitude}`
  const apple = `coordinate=${position}&name=${encodeURIComponent(place.name)}`
  const google = new URLSearchParams({ api: '1', query: position })
  return (
    <section className="place">
      <p>{place.name}</p>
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
      <FoundPlaces text={text} language={language} typed={typed} onPick={pick} />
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

function FoundPlaces({ text, language, typed, onPick }: { text: Messages; language: Language; typed: string; onPick: (place: Place) => void }) {
  const search = useCallback((query: string, cancel: AbortSignal) => findPlaces(query, language, cancel), [language])
  const answer = useSearch(typed, search, TYPING_PAUSES_MS.places)

  if (!answer) return
  if (!answer.found) return <p className="hint">{text.placesUnavailable}</p>
  if (!answer.found.length) return answer.current && <p className="hint">{text.noPlace}</p>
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
