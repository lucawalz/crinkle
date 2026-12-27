import ball1 from './paper/ball-1.webp'
import ball2 from './paper/ball-2.webp'
import ball3 from './paper/ball-3.webp'
import ball4 from './paper/ball-4.webp'

export type Spot = { x: number; y: number; turn: number }

export const BALLS = [ball1, ball2, ball3, ball4]
export const BALL_SIZE = 84
export const BOWL_VIEW = { x: 10, y: 10, width: 250, height: 242 }

export const PILE: Spot[] = [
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
