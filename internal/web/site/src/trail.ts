import { useEffect, useEffectEvent, useRef, useState } from 'react'

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)

export function useTrail<Page>(start: Page, onSystemBack: (page: Page) => void) {
  const [page, setPage] = useState(start)
  const trail = useRef([start])
  const position = useRef(0)
  const rewinding = useRef(0)

  function open(next: Page) {
    if (!same(next, page)) {
      position.current += 1
      trail.current.splice(position.current, Infinity, next)
      if (!rewinding.current) history.pushState(position.current, '')
    }
    setPage(next)
  }

  function goBack(to: Page) {
    const known = trail.current.slice(0, position.current + 1).findLastIndex((each) => same(each, to))
    if (known < 0) trail.current[position.current] = to
    else if (known < position.current) {
      rewinding.current += 1
      history.go(known - position.current)
      position.current = known
    }
    setPage(to)
  }

  const follow = useEffectEvent(({ state }: PopStateEvent) => {
    const index = Number(state ?? 0)
    if (rewinding.current) {
      rewinding.current -= 1
      if (rewinding.current) return
      for (let missing = index + 1; missing <= position.current; missing++) history.pushState(missing, '')
      return
    }
    const target = trail.current[index]
    if (!target || index === position.current) return
    position.current = index
    onSystemBack(target)
    setPage(target)
  })

  useEffect(() => {
    const listener = (event: PopStateEvent) => follow(event)
    addEventListener('popstate', listener)
    return () => removeEventListener('popstate', listener)
  }, [])

  return { page, open, goBack }
}
