import { useEffect, useState } from 'react'
import { findTitles, type FoundTitle, type Streaming, type TitleAbout, type TitleRef } from './api.ts'
import { TYPING_PAUSES_MS, type MatchSource } from './jars.ts'
import { longDate, type Language, type Messages } from './messages.ts'
import tmdbLogo from './tmdb.svg'

const POSTERS = 'https://image.tmdb.org/t/p/w185'
const COVERS = 'https://covers.openlibrary.org/b/id/'
const COVER_SIZE = '-M.jpg'
const OPEN_LIBRARY_SITE = 'https://openlibrary.org'
const OPEN_STREET_MAP_SITE = 'https://www.openstreetmap.org/copyright'
const OPEN_FREE_MAP_SITE = 'https://openfreemap.org'
const TRAILERS = 'https://www.youtube.com/watch?v='
const JUSTWATCH_SITE = 'https://www.justwatch.com'
const OUTDATED_AFTER_MS = 26 * 60 * 60 * 1000
const TMDB_SITE = 'https://www.themoviedb.org'
const TMDB_NOTICE = 'Crinkle uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.'

type Answer = { query: string; found?: FoundTitle[] }

function imageOf(kind: TitleRef['kind'], poster: string): string {
  return kind === 'book' ? COVERS + poster + COVER_SIZE : POSTERS + poster
}

export function Matches({ text, source, typed, onPick }: { text: Messages; source: MatchSource; typed: string; onPick: (match: TitleRef) => void }) {
  const [answer, setAnswer] = useState<Answer>()
  const query = typed.trim()

  useEffect(() => {
    if (!query) return
    const search = new AbortController()
    const show = (found?: FoundTitle[]) => {
      if (!search.signal.aborted) setAnswer({ query, found })
    }
    const pause = setTimeout(() => findTitles(source, query, search.signal).then(show, () => show()), TYPING_PAUSES_MS[source])
    return () => {
      clearTimeout(pause)
      search.abort()
    }
  }, [source, query])

  if (!query || !answer) return
  if (!answer.found) return <p className="hint">{text.matchesUnavailable}</p>
  if (!answer.found.length) return answer.query === query && <p className="hint">{text.noMatch}</p>
  return (
    <ul className="matches">
      {answer.found.map(({ kind, id, title, originalTitle, year, poster, people }) => (
        <li key={`${kind} ${id}`}>
          <button type="button" onClick={() => onPick({ kind, id })}>
            {poster ? <img src={imageOf(kind, poster)} alt="" /> : <i aria-hidden="true" />}
            <b>{title || originalTitle}</b>
            {title && originalTitle !== title && <small>{originalTitle}</small>}
            <small>{[text.kinds[kind], year].filter(Boolean).join(', ')}</small>
            {people.length > 0 && <small>{people.join(', ')}</small>}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function TitleFacts({ text, language, title, kind, about }: { text: Messages; language: Language; title: string; kind: TitleRef['kind']; about: TitleAbout }) {
  const { overview, genres, trailer } = about[language]
  const rating = new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const facts = [text.kinds[kind], about.year, about.runtime > 0 && text.minutes(about.runtime), about.rating > 0 && `★ ${rating.format(about.rating)}`]
  return (
    <section className="facts">
      {about.poster && <img src={imageOf(kind, about.poster)} alt="" />}
      <div>
        <p>{facts.filter(Boolean).join(', ')}</p>
        {about.originalTitle !== title && <p>{kind === 'book' ? about.originalTitle : text.originalTitle(about.originalTitle)}</p>}
        {about.people.length > 0 && <p>{about.people.join(', ')}</p>}
        {genres.length > 0 && <p>{genres.join(', ')}</p>}
        {trailer && (
          <a href={TRAILERS + encodeURIComponent(trailer)} target="_blank" rel="noreferrer">
            {text.trailer}
          </a>
        )}
      </div>
      {overview && <p>{overview}</p>}
    </section>
  )
}

export function StreamingOn({ text, language, streaming, checkedAt }: { text: Messages; language: Language; streaming: Streaming; checkedAt: string }) {
  const { services, others } = streaming
  const [now, setNow] = useState(Date.now)
  const outdated = now - Date.parse(checkedAt) > OUTDATED_AFTER_MS

  useEffect(() => {
    const update = () => setNow(Date.now())
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  if (!services || !others) return
  return (
    <section className="streaming">
      {services.length + others.length > 0 ? (
        <ul aria-label={text.streaming}>
          {services.map((name) => (
            <li key={name}>
              <strong>{name}</strong>
            </li>
          ))}
          {others.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      ) : (
        <p>{text.noSubscription}</p>
      )}
      {outdated && <small>{text.asOf(longDate(checkedAt, language))}</small>}
      <small>
        <JustWatch text={text} />
      </small>
    </section>
  )
}

function JustWatch({ text }: { text: Messages }) {
  return (
    <>
      {text.streaming}:{' '}
      <a href={JUSTWATCH_SITE} target="_blank" rel="noreferrer">
        JustWatch
      </a>
    </>
  )
}

export function Credits({ text }: { text: Messages }) {
  return (
    <div className="account">
      <h1>{text.about}</h1>
      <p>{text.titlesFrom}</p>
      <a href={TMDB_SITE} target="_blank" rel="noreferrer">
        <img src={tmdbLogo} alt="TMDB" width="140" />
      </a>
      <small lang="en">{TMDB_NOTICE}</small>
      <p>
        <JustWatch text={text} />
      </p>
      <p>
        {text.booksFrom}:{' '}
        <a href={OPEN_LIBRARY_SITE} target="_blank" rel="noreferrer">
          Open Library
        </a>
      </p>
      <p>
        {text.mapsFrom}: ©{' '}
        <a href={OPEN_STREET_MAP_SITE} target="_blank" rel="noreferrer">
          OpenStreetMap
        </a>
        ,{' '}
        <a href={OPEN_FREE_MAP_SITE} target="_blank" rel="noreferrer">
          OpenFreeMap
        </a>
      </p>
    </div>
  )
}
