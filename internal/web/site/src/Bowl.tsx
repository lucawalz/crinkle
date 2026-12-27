import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { seedOf } from './crumple.ts'
import { ballSprite, PAPERS, spriteSize } from './paper.ts'
import { GLASS, settle, type BowlSize } from './pile.ts'
import { place, startPull, type BallLook, type Pull, type PullHooks } from './pull.ts'
import { usePaper } from './usePaper.ts'

const UNIT = 100
const NECK = GLASS.neck * UNIT
const RIM = GLASS.rim * UNIT
const FLOOR = GLASS.floor * UNIT
const RIM_DEPTH = 8
const FRONT_RIM = `M${-NECK} ${RIM} A${NECK} ${RIM_DEPTH} 0 0 0 ${NECK} ${RIM}`
const VIEW = `${-UNIT} ${-UNIT} ${2 * UNIT} ${2 * UNIT}`
const BODY = `M${-NECK} ${RIM} V-76 C${-NECK} -67 -100 -45 -100 6 C-100 52 -72 ${FLOOR} -50 ${FLOOR} H50 C72 ${FLOOR} 100 52 100 6 C100 -45 ${NECK} -67 ${NECK} -76 V${RIM}`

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

  const frame = { left: (size.panel - 2 * size.reach) / 2, top: size.middle - size.reach, width: 2 * size.reach, height: 2 * size.reach }
  return (
    <div className="bowl" aria-hidden="true">
      <svg viewBox={VIEW} style={frame}>
        <ellipse cy={FLOOR + 3} rx="72" ry="6" className="ground" />
        <path d={BODY} className="glass" />
        <ellipse cy={RIM} rx={NECK} ry={RIM_DEPTH} className="rim" />
      </svg>
      <div className="pile" ref={pile}>
        {balls.map((look) => (
          <Ball key={look.id} look={look} radius={bowl.radius} front={front} ready={ready} />
        ))}
      </div>
      <svg viewBox={VIEW} style={frame} className="front">
        <path d={BODY} className="edge" />
        <path d={FRONT_RIM} className="edge" />
      </svg>
    </div>
  )
}
