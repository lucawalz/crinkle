import { useId } from 'react'
import ball1 from './paper/ball-1.webp'
import ball2 from './paper/ball-2.webp'
import ball3 from './paper/ball-3.webp'
import ball4 from './paper/ball-4.webp'

const BALLS = [ball1, ball2, ball3, ball4]
const BALL_SIZE = 84
const RIM = '#8d8a84'
const SHADE = '#77746e'
const BODY = 'M63 24 V40 Q63 46 59 50 A118 118 0 0 0 70 238 Q74 242 82 242 H188 Q196 242 200 238 A118 118 0 0 0 211 50 Q207 46 207 40 V24'

const PILE = [
  { x: 135, y: 210, turn: 79 },
  { x: 181, y: 210, turn: 35 },
  { x: 89, y: 210, turn: 59 },
  { x: 211, y: 176, turn: 142 },
  { x: 59, y: 176, turn: 33 },
  { x: 110, y: 170, turn: 52 },
  { x: 159, y: 170, turn: 271 },
  { x: 218, y: 130, turn: 224 },
  { x: 52, y: 130, turn: 229 },
  { x: 118, y: 121, turn: 128 },
  { x: 167, y: 121, turn: 87 },
  { x: 200, y: 86, turn: 47 },
  { x: 71, y: 86, turn: 176 },
  { x: 160, y: 60, turn: 328 },
  { x: 112, y: 59, turn: 347 },
]

export function Bowl({ color, notes }: { color: string; notes: number }) {
  const id = useId()
  return (
    <svg className="bowl" viewBox="10 10 250 242" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}globe`} gradientUnits="userSpaceOnUse" cx="135" cy="140" r="119">
          <stop offset=".72" stopColor={SHADE} stopOpacity="0" />
          <stop offset=".93" stopColor={SHADE} stopOpacity=".16" />
          <stop offset="1" stopColor="#5f5c57" stopOpacity=".42" />
        </radialGradient>
        <linearGradient id={`${id}shine`} x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".85" />
          <stop offset="1" stopColor="#fff" stopOpacity=".1" />
        </linearGradient>
      </defs>
      <ellipse cx="135" cy="242" rx="84" ry="6" fill="#4a3226" opacity=".2" />
      <path d={`${BODY} Z`} fill="#fff" opacity=".45" />
      <ellipse cx="135" cy="22" rx="74" ry="7" fill="#e8e0d0" stroke={RIM} strokeWidth="1.5" />
      {PILE.slice(0, notes).map(({ x, y, turn }, i) => (
        <image
          key={i}
          href={BALLS[i % BALLS.length]}
          width={BALL_SIZE}
          height={BALL_SIZE}
          transform={`translate(${x} ${y}) rotate(${turn}) translate(${-BALL_SIZE / 2} ${-BALL_SIZE / 2})`}
        />
      ))}
      <path d={BODY} fill={`url(#${id}globe)`} stroke={RIM} strokeWidth="1.8" />
      <path d="M62 32 Q135 45 208 32 V50 Q135 64 62 50 Z" fill={color} />
      <path d="M61 22 A74 7 0 0 0 209 22 V27 A74 7 0 0 1 61 27 Z" fill="#fff" fillOpacity=".65" stroke={RIM} strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M42 98 Q54 74 76 64 Q84 66 80 72 Q62 84 52 106 Q42 108 42 98 Z" fill={`url(#${id}shine)`} />
      <path d="M238 118 Q246 160 222 194" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity=".6" />
    </svg>
  )
}
