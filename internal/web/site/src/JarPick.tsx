import { useLayoutEffect, useRef } from 'react'
import { Icon } from './Icon.tsx'
import { JARS, type Jar } from './jars.ts'
import type { Messages } from './messages.ts'

export function JarPick({ text, label, value, folded, onPick }: { text: Messages; label: string; value?: Jar['id']; folded?: boolean; onPick: (jar: Jar) => void }) {
  const picked = useRef<HTMLButtonElement>(null)
  const shown = useRef(value)

  useLayoutEffect(() => {
    if (!picked.current) return
    const row = picked.current.parentElement!
    const left = picked.current.offsetLeft - (row.clientWidth - picked.current.offsetWidth) / 2
    if (shown.current === value) row.scrollLeft = left
    else row.scrollTo?.({ left, behavior: matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    shown.current = value
  }, [value, folded])

  return (
    <div className="pick" role="group" aria-label={label}>
      {JARS.filter(({ id }) => !folded || id === value).map((each) => (
        <button type="button" key={each.id} ref={each.id === value ? picked : undefined} aria-pressed={folded ? undefined : each.id === value} aria-expanded={folded ? false : undefined} onClick={() => onPick(each)}>
          <Icon shape={each.id} />
          {text.jars[each.id]}
        </button>
      ))}
    </div>
  )
}
