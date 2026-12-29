import { flushSync } from 'react-dom'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { slide, type Move } from './slide.ts'

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)

const APP_NAME = 'Crinkle'

export function arrive() {
  const heading = document.querySelector<HTMLElement>('main h1')
  const name = (heading?.getAttribute('aria-label') ?? heading?.textContent)?.trim() || APP_NAME
  document.title = name.includes(APP_NAME) ? name : `${name} · ${APP_NAME}`
  if (document.activeElement?.matches('input, textarea')) return
  const target = heading ?? document.querySelector('main')
  if (!target) return
  target.tabIndex = -1
  target.focus({ preventScroll: true })
}

export function useTrail<Page>(start: Page, moveOf: (from: Page, to: Page, back: boolean) => Move, onSystemBack: (page: Page) => void) {
  const [page, setPage] = useState(start)
  const trail = useRef([start])
  const position = useRef(0)
  const rewinding = useRef(0)
  const scrolled = useRef([0])
  const arrivedAt = useRef(page)

  useLayoutEffect(() => {
    scrollTo(0, scrolled.current[position.current] ?? 0)
    if (arrivedAt.current === page) return
    arrivedAt.current = page
    arrive()
  }, [page])

  useLayoutEffect(
    () => () => {
      document.title = APP_NAME
    },
    [],
  )

  function open(next: Page, still = false) {
    const from = trail.current[position.current]
    if (same(next, from)) return setPage(next)
    scrolled.current.splice(position.current, Infinity, scrollY)
    position.current += 1
    trail.current.splice(position.current, Infinity, next)
    if (!rewinding.current) history.pushState(position.current, '')
    if (still) setPage(next)
    else slide(moveOf(from, next, false), () => setPage(next))
  }

  function goBack(to: Page) {
    const from = trail.current[position.current]
    const known = trail.current.slice(0, position.current + 1).findLastIndex((each) => same(each, to))
    if (known < 0) {
      trail.current[position.current] = to
      scrolled.current[position.current] = 0
    } else if (known < position.current) {
      rewinding.current += 1
      history.go(known - position.current)
      position.current = known
    }
    if (same(from, to)) setPage(to)
    else slide(moveOf(from, to, true), () => setPage(to))
  }

  function show(index: number) {
    const target = trail.current[index]
    if (!target || index === position.current) return
    position.current = index
    onSystemBack(target)
    setPage(target)
  }

  const follow = useEffectEvent(({ state }: PopStateEvent) => {
    const index = Number(state ?? 0)
    if (rewinding.current) {
      rewinding.current -= 1
      if (rewinding.current) return
      for (let missing = index + 1; missing <= position.current; missing++) history.pushState(missing, '')
      return
    }
    show(index)
  })

  const followEarly = useEffectEvent(({ navigationType, destination }: NavigateEvent) => {
    const now = navigation.currentEntry
    if (navigationType !== 'traverse' || rewinding.current || !now) return
    flushSync(() => show(position.current + destination.index - now.index))
  })

  useEffect(() => {
    const listener = (event: PopStateEvent) => follow(event)
    const early = (event: NavigateEvent) => followEarly(event)
    const browser = 'navigation' in window ? navigation : undefined
    addEventListener('popstate', listener)
    browser?.addEventListener('navigate', early)
    return () => {
      removeEventListener('popstate', listener)
      browser?.removeEventListener('navigate', early)
    }
  }, [])

  return { page, open, goBack }
}
