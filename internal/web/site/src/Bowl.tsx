import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { seedOf } from './crumple.ts'
import { ballSprite, PAPERS, spriteSize } from './paper.ts'
import { BOWL_VIEW, settle, type BowlSize } from './pile.ts'
import { place, startPull, type BallLook, type Pull, type PullHooks } from './pull.ts'
import { usePaper } from './usePaper.ts'

const { width: WIDTH, neck: NECK, rim: RIM, rimReach: REACH } = BOWL_VIEW
const LEFT = WIDTH / 2 - REACH
const RIGHT = WIDTH / 2 + REACH
const SHAPE = `M${LEFT} ${RIM} V34 C${LEFT} 52 18 62 0 ${NECK} H${WIDTH} C${WIDTH - 18} 62 ${RIGHT} 52 ${RIGHT} 34 V${RIM}`
const EDGES = `M${LEFT} ${RIM} V34 C${LEFT} 52 18 62 0 ${NECK} M${WIDTH} ${NECK} C${WIDTH - 18} 62 ${RIGHT} 52 ${RIGHT} 34 V${RIM}`

function Ball({ look, radius, front, ready }: { look: BallLook; radius: number; front: boolean; ready: boolean }) {
  const holder = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (!ready) return
    return ballSprite(seedOf(look.id), look.color, radius, front, (sprite) => holder.current?.replaceChildren(sprite))
  }, [look.id, look.color, radius, front, ready])
  const size = spriteSize(radius)
  return (
    <span ref={holder} style={{ width: size, height: size }}>
      <i style={{ width: 2 * radius, height: 2 * radius, background: PAPERS[look.color].fill }} />
    </span>
  )
}

type Props = {
  looks: BallLook[]
  size: BowlSize
  front: boolean
  hooks?: Omit<PullHooks, 'onPaperLost'>
  pullRef: RefObject<Pull | null>
}

export function Bowl({ looks, size, front, hooks, pullRef }: Props) {
  const ready = usePaper()
  const [papersLost, setPapersLost] = useState(0)
  const pile = useRef<HTMLDivElement>(null)
  const key = JSON.stringify([looks, size])
  const [balls, bowl, spots] = useMemo(() => {
    const [each, room] = JSON.parse(key) as [BallLook[], BowlSize]
    return [each, room, settle(each.map(({ id }) => seedOf(id)), room)] as const
  }, [key])
  const pullable = Boolean(hooks)

  const draw = useEffectEvent(async (author?: string) => hooks?.draw(author))
  const onOut = useEffectEvent((out: boolean) => hooks?.onOut(out))
  const onOpened = useEffectEvent(() => hooks?.onOpened())

  useLayoutEffect(() => {
    if (!pullable) {
      spots.forEach((spot, i) => place(pile.current!.children[i] as HTMLElement, spot))
      return
    }
    const started = startPull(pile.current!, balls, spots, bowl, {
      draw: (author) => draw(author),
      onOut: (out) => onOut(out),
      onOpened: () => onOpened(),
      onPaperLost: () => setPapersLost((count) => count + 1),
    })
    pullRef.current = started
    return () => {
      started.stop()
      pullRef.current = null
      onOut(false)
    }
  }, [balls, bowl, spots, pullable, papersLost, ready, pullRef])

  return (
    <div className="bowl" aria-hidden="true">
      <svg viewBox={`0 0 ${WIDTH} ${NECK}`}>
        <path d={SHAPE} className="glass" />
        <path d={EDGES} className="edge" />
        <ellipse cx={WIDTH / 2} cy={RIM} rx={REACH} ry="17" className="rim" />
      </svg>
      <div className="pile" ref={pile}>
        {balls.map((look) => (
          <Ball key={look.id} look={look} radius={bowl.radius} front={front} ready={ready} />
        ))}
      </div>
    </div>
  )
}
