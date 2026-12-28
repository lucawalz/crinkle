import { flushSync } from 'react-dom'
import { animateView, spring } from 'motion'
import { animate } from 'motion/mini'

const MOVES = {
  forward: { old: ['none', 'translateX(-25%)'], new: ['translateX(100%)', 'none'] },
  back: { old: ['none', 'translateX(100%)'], new: ['translateX(-25%)', 'none'] },
  up: { old: ['none', 'none'], new: ['translateY(100%)', 'none'] },
  down: { old: ['none', 'translateY(100%)'], new: ['none', 'none'] },
}
const NUDGE_PX = 48
const SPRING = { type: 'spring', visualDuration: 0.28, bounce: 0 } as const

export type Move = { to: keyof typeof MOVES; lift?: [from: string, to: string] }

export const isStill = () => !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches

export function slide(move: Move, change: () => void) {
  if (isStill()) return change()
  document.documentElement.dataset.move = move.to
  const view = animateView(() => flushSync(change), { ...SPRING, interrupt: 'immediate' })
    .old({ transform: MOVES[move.to].old })
    .new({ transform: MOVES[move.to].new })
  if (move.lift) view.add(...move.lift)
}

export function slideIn(content: Element[], from: 'left' | 'right') {
  if (isStill()) return
  const start = from === 'left' ? -NUDGE_PX : NUDGE_PX
  animate(content, { opacity: [0, 1], transform: [`translateX(${start}px)`, 'none'] }, { ...SPRING, type: spring })
}
