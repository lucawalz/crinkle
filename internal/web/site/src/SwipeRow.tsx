import { SwipeAction, SwipeActionContent, SwipeActions, SwipeContent, SwipeItem } from '@ncdai/react-swipe-actions'
import { domAnimation, LazyMotion, useReducedMotion } from 'motion/react'
import { li as MotionRow } from 'motion/react-m'
import { useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Icon, type Shape } from './Icon.tsx'

export type RowAction = { shape: Shape; label: string; leaves?: boolean; onPick: () => void | false | Promise<boolean> }
export type RowActions = { left?: RowAction[]; right?: RowAction[] }
type Side = keyof RowActions

const FULL_SWIPE = 0.6
const BACK_GESTURE_WIDTH = 30
const CLOSE_GAP = { height: 0, borderTopWidth: 0, transition: { duration: 0.28, delay: 0.12, ease: [0.32, 0.72, 0, 1] as const } }

export function SwipeRow({ left = [], right = [], children }: RowActions & { children: ReactNode }) {
  const [gone, setGone] = useState<Side>()
  const calm = useReducedMotion()
  const unspentDrag = useRef<HTMLElement>(null)
  if (!left.length && !right.length && !gone) return <li>{children}</li>

  async function pick(side: Side, { leaves, onPick }: RowAction) {
    const picked = onPick()
    if (leaves && picked) setGone(side)
    if (!(await picked)) setGone(undefined)
  }

  // A finger drag ends without a click, so the library would swallow the next tap instead.
  function press(event: PointerEvent) {
    unspentDrag.current?.click()
    unspentDrag.current = null
    if (event.clientX < BACK_GESTURE_WIDTH) event.stopPropagation()
  }

  function release({ currentTarget }: PointerEvent) {
    unspentDrag.current = currentTarget.querySelector('[data-dragging]')
  }

  const strip = (side: Side, actions: RowAction[]) =>
    actions.length > 0 && (
      <SwipeActions side={side} fullSwipe>
        {actions.map((action) => (
          <SwipeAction key={action.shape} aria-label={action.label} className={`row-action ${action.shape}`} onClick={() => void pick(side, action)}>
            <SwipeActionContent>
              <Icon shape={action.shape} />
            </SwipeActionContent>
          </SwipeAction>
        ))}
      </SwipeActions>
    )

  return (
    <LazyMotion features={domAnimation}>
      <SwipeItem
        render={<MotionRow exit={gone && !calm ? CLOSE_GAP : undefined} />}
        className="swiping"
        data-gone={gone}
        fullSwipeThreshold={FULL_SWIPE}
        onPointerDownCapture={press}
        onPointerUpCapture={release}
        onPointerCancelCapture={release}
      >
        {strip('left', left)}
        {strip('right', right)}
        <SwipeContent className="swiped-content">{children}</SwipeContent>
      </SwipeItem>
    </LazyMotion>
  )
}
