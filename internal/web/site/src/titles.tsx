import { useEffect, useState } from 'react'
import { findTitles, type FoundTitle, type TitleAbout, type TitleRef } from './api.ts'
import type { Language, Messages } from './messages.ts'

const POSTERS = 'https://image.tmdb.org/t/p/w185'
const TRAILERS = 'https://www.youtube.com/watch?v='
const TYPING_PAUSE_MS = 300
const SHORTEST_SEARCH = 2

type Answer = { query: string; found?: FoundTitle[] }

export function Matches({ text, typed, onPick }: { text: Messages; typed: string; onPick: (match: TitleRef) => void }) {
  const [answer, setAnswer] = useState<Answer>()
  const query = typed.trim()

  useEffect(() => {
    if (query.length < SHORTEST_SEARCH) return
    const search = new AbortController()
    const show = (found?: FoundTitle[]) => {
      if (!search.signal.aborted) setAnswer({ query, found })
    }
    const pause = setTimeout(() => findTitles(query, search.signal).then(show, () => show()), TYPING_PAUSE_MS)
    return () => {
      clearTimeout(pause)
      search.abort()
    }
  }, [query])

  if (query.length < SHORTEST_SEARCH || !answer) return
  if (!answer.found) return <p className="hint">{text.noMatches}</p>
  if (!answer.found.length) return answer.query === query && <p className="hint">{text.noMatch}</p>
  return (
    <ul className="matches">
      {answer.found.map(({ kind, id, title, originalTitle, year, poster, people }) => (
        <li key={`${kind} ${id}`}>
          <button type="button" onClick={() => onPick({ kind, id })}>
            {poster ? <img src={POSTERS + poster} alt="" /> : <i aria-hidden="true" />}
            <b>{title}</b>
            {originalTitle !== title && <small>{originalTitle}</small>}
            <small>{[text.kinds[kind], year].filter(Boolean).join(', ')}</small>
            {people.length > 0 && <small>{people.join(', ')}</small>}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function TitleFacts({ text, language, kind, about }: { text: Messages; language: Language; kind: TitleRef['kind']; about: TitleAbout }) {
  const { overview, genres, trailer } = about[language]
  const rating = new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const facts = [text.kinds[kind], about.year, about.runtime > 0 && text.minutes(about.runtime), about.rating > 0 && `★ ${rating.format(about.rating)}`]
  return (
    <section className="facts">
      {about.poster && <img src={POSTERS + about.poster} alt="" />}
      <div>
        <p>{facts.filter(Boolean).join(', ')}</p>
        {about.originalTitle !== about.title && <p>{text.originalTitle(about.originalTitle)}</p>}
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
