import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { titleOf, type Note } from './api.ts'
import { BowlBack, BowlFront, VIEW_BOX } from './Bowl.tsx'
import { signature, type Language, type Messages } from './messages.ts'
import { BALL_SIZE, BALLS, BOWL_VIEW, PILE } from './pile.ts'
import { startPull, type Pull } from './pull.ts'

type Props = {
  text: Messages
  language: Language
  color: string
  label: string
  notes: number
  onDraw: () => Promise<Note | undefined>
  onDrawEnd: () => void
  onOpened: (note: Note) => void
}

const BALL_STYLE = { width: `${(BALL_SIZE / BOWL_VIEW.width) * 100}%` }

export function DrawBowl({ text, language, color, label, notes, onDraw, onDrawEnd, onOpened }: Props) {
  const [out, setOut] = useState(false)
  const [papersLost, setPapersLost] = useState(0)
  const pile = useRef<HTMLDivElement>(null)
  const pull = useRef<Pull>(null)
  const drawn = useRef<Note>(undefined)
  const balls = Math.min(notes, PILE.length)

  const end = useEffectEvent(() => {
    if (!drawn.current) return
    drawn.current = undefined
    onDrawEnd()
  })
  const draw = useEffectEvent(async () => {
    drawn.current = await onDraw()
    if (!pull.current) end()
    return drawn.current && { title: titleOf(drawn.current), author: signature(drawn.current, language) }
  })
  const opened = useEffectEvent(() => {
    if (drawn.current) onOpened(drawn.current)
  })

  useLayoutEffect(() => {
    pull.current = startPull(pile.current!, PILE.slice(0, balls), {
      draw: () => draw(),
      onOut: setOut,
      onOpened: () => opened(),
      onPaperLost: () => setPapersLost((count) => count + 1),
    })
    return () => {
      pull.current?.stop()
      pull.current = null
      setOut(false)
      end()
    }
  }, [balls, papersLost])

  return (
    <>
      <div className="draw-bowl">
        <svg className={out ? 'bowl aside' : 'bowl'} viewBox={VIEW_BOX} aria-hidden="true">
          <BowlBack />
        </svg>
        <div className={out ? 'pile aside' : 'pile'} ref={pile} aria-hidden="true">
          {PILE.slice(0, balls).map((_, i) => (
            <img key={i} src={BALLS[i % BALLS.length]} alt="" draggable={false} style={BALL_STYLE} />
          ))}
        </div>
        <svg className={out ? 'bowl glass aside' : 'bowl glass'} viewBox={VIEW_BOX} aria-hidden="true">
          <BowlFront color={color} />
        </svg>
      </div>
      {out && (
        <p className="pull-hint" role="status">
          {text.pullApart}
        </p>
      )}
      <button type="button" className="plain draw" onClick={() => pull.current?.openAny()}>
        {out ? text.unfold : label}
      </button>
    </>
  )
}
