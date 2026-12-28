import { animate } from 'motion/mini'
import { useRef, useState } from 'react'
import type { Messages } from './messages.ts'
import { isStill } from './slide.ts'

const CRACKS = 3
const SHELL = 'M216 152a88 88 0 0 1-176 0c0-30.77 10.7-64.46 29.34-92.44C87.53 32.29 109.46 16 128 16s40.47 16.29 58.66 43.56C205.3 87.54 216 121.23 216 152'
const CRACK = '30 132 62 112 84 142 110 108 136 146 162 112 186 140 226 118'
const WOBBLE = { transform: ['none', 'rotate(-9deg)', 'rotate(7deg)', 'rotate(-4deg)', 'none'] }

export function Egg({ text }: { text: Messages }) {
  const [taps, setTaps] = useState(0)
  const [message, setMessage] = useState(() => Math.floor(Math.random() * text.eggMessages.length))
  const shell = useRef<SVGSVGElement>(null)
  const open = taps > CRACKS

  return (
    <div className="egg">
      <p role="status">{open && <span>{text.eggMessages[message]}</span>}</p>
      <button
        type="button"
        aria-label={text.egg}
        onClick={() => {
          setTaps(open ? 0 : taps + 1)
          if (open) setMessage((message + 1 + Math.floor(Math.random() * (text.eggMessages.length - 1))) % text.eggMessages.length)
          if (shell.current && !open && !isStill()) animate(shell.current, WOBBLE, { duration: 0.35 })
        }}
      >
        <svg ref={shell} className={open ? 'open' : undefined} viewBox="0 0 256 256" aria-hidden="true">
          <clipPath id="egg-top">
            <polygon points={`0 0 0 132 ${CRACK} 256 118 256 0`} />
          </clipPath>
          <clipPath id="egg-bottom">
            <polygon points={`0 256 0 132 ${CRACK} 256 118 256 256`} />
          </clipPath>
          <clipPath id="egg-shell">
            <path d={SHELL} />
          </clipPath>
          {['bottom', 'top'].map((half) => (
            <g key={half} className={`egg-${half}`}>
              <path d={SHELL} clipPath={`url(#egg-${half})`} />
            </g>
          ))}
          {!open && (
            <>
              <path d={SHELL} />
              <polyline points={CRACK} clipPath="url(#egg-shell)" pathLength={CRACKS} strokeDasharray={CRACKS} strokeDashoffset={CRACKS - taps} />
            </>
          )}
        </svg>
      </button>
    </div>
  )
}
