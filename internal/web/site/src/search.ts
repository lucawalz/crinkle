import { useEffect, useState } from 'react'

export type Search<Found> = (query: string, cancel: AbortSignal) => Promise<Found[]>

export function useSearch<Found>(typed: string, search: Search<Found>, pauseMs: number) {
  const [answer, setAnswer] = useState<{ query: string; found?: Found[] }>()
  const query = typed.trim()

  useEffect(() => {
    if (!query) return
    const running = new AbortController()
    const show = (found?: Found[]) => {
      if (!running.signal.aborted) setAnswer({ query, found })
    }
    const pause = setTimeout(() => search(query, running.signal).then(show, () => show()), pauseMs)
    return () => {
      clearTimeout(pause)
      running.abort()
    }
  }, [query, search, pauseMs])

  if (!query) return
  const continues = answer && (query.startsWith(answer.query) || answer.query.startsWith(query))
  return { found: continues ? answer.found : undefined, searching: answer?.query !== query }
}
