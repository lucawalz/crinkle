import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { Note } from './api.ts'
import { BowlBack, BowlFront, VIEW_BOX } from './Bowl.tsx'
import { signature, type Language, type Messages } from './messages.ts'
import { BALLS, PILE } from './pile.ts'
import { startPull, type Pull } from './pull.ts'

type Props = {
  text: Messages
  language: Language
  color: string
  notes: number
  onDraw: () => Promise<Note | undefined>
  onOpened: (note: Note) => void
}

export function DrawBowl({ text, language, color, notes, onDraw, onOpened }: Props) {
  const [out, setOut] = useState(false)
  const pile = useRef<HTMLDivElement>(null)
  const pull = useRef<Pull>(null)
  const drawn = useRef<Note>(undefined)
  const balls = Math.min(notes, PILE.length)

  const draw = useEffectEvent(async () => {
    drawn.current = await onDraw()
    return drawn.current && { title: drawn.current.title, author: signature(drawn.current, language) }
  })
  const opened = useEffectEvent(() => {
    if (drawn.current) onOpened(drawn.current)
  })

  useEffect(() => {
    pull.current = startPull(pile.current!, PILE.slice(0, balls), { draw: () => draw(), onOut: setOut, onOpened: () => opened() })
    return () => {
      pull.current?.stop()
      setOut(false)
    }
  }, [balls])

  return (
    <>
      <div className="draw-bowl">
        <svg className={out ? 'bowl aside' : 'bowl'} viewBox={VIEW_BOX} aria-hidden="true">
          <BowlBack />
        </svg>
        <div className={out ? 'pile aside' : 'pile'} ref={pile} aria-hidden="true">
          {PILE.slice(0, balls).map((_, i) => (
            <img key={i} src={BALLS[i % BALLS.length]} alt="" draggable={false} />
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
        {out ? text.unfold : text.drawAny}
      </button>
    </>
  )
}
