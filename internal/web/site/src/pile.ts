import { seeded } from './crumple.ts'

export type Body = { x: number; y: number; oldX: number; oldY: number }
export type BowlSize = { panel: number; height: number; reach: number; middle: number; radius: number; rim: number; floor: number }

export const GLASS = { rim: -0.86, floor: 0.84, neck: 0.66, neckHeight: 0.19 }

const REACH = { ofWidth: 0.402, largest: 230 }
const BUTTONS = 128
const GAP = 16
const GLASS_HEIGHT = 1.85
const RADIUS = 0.295
const SPACING = 1.74
export const MOST_BALLS = 8
const GRAVITY = 3400
const FRAME_SECONDS = 1 / 60
const DAMPING = 0.97
const COLLISION_ROUNDS = 10
const SETTLE_STEPS = 260
const STILL = 0.15
const MAX_RISE = 3
const MAX_TRAVEL = 20
const PER_ROW = 3

export const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x))

export function bowlOf(width: number, height: number): BowlSize {
  const room = Math.max(height - BUTTONS, 0)
  const reach = Math.max(Math.min(width * REACH.ofWidth, room / GLASS_HEIGHT, REACH.largest), 60)
  const middle = Math.max(room / 2, reach * 0.95)
  return { panel: 2 * reach + GAP, height, reach, middle, radius: reach * RADIUS, rim: middle + GLASS.rim * reach, floor: middle + GLASS.floor * reach }
}

export function keepInside(body: Body, { panel, reach, middle, radius, rim, floor }: BowlSize) {
  body.y = Math.min(body.y, floor - radius)
  const away = (body.y - middle) / reach
  const wide = body.y < rim + GLASS.neckHeight * reach ? GLASS.neck : Math.sqrt(Math.max(0, 1 - (away / (away > 0 ? 0.96 : 1.02)) ** 2))
  const room = Math.max(wide * reach - radius, 0)
  body.x = clamp(body.x, panel / 2 - room, panel / 2 + room)
}

function pushApart(a: Body, b: Body, spacing: number, held?: Body) {
  const x = b.x - a.x
  const y = b.y - a.y
  const gap = Math.hypot(x, y) || 0.01
  const overlap = spacing - gap
  if (overlap <= 0) return
  const share = a === held ? 0 : b === held ? 1 : 0.5
  a.x -= (x / gap) * overlap * share
  a.y -= (y / gap) * overlap * share
  b.x += (x / gap) * overlap * (1 - share)
  b.y += (y / gap) * overlap * (1 - share)
}

export function tumble(solid: Body[], bowl: BowlSize, held?: Body): boolean {
  const loose = solid.filter((body) => body !== held)
  for (const body of loose) {
    const moveX = (body.x - body.oldX) * DAMPING
    const moveY = (body.y - body.oldY) * DAMPING
    body.oldX = body.x
    body.oldY = body.y
    body.x += moveX
    body.y += moveY + GRAVITY * FRAME_SECONDS ** 2
  }
  for (let round = 0; round < COLLISION_ROUNDS; round++) {
    solid.forEach((a, i) => solid.slice(i + 1).forEach((b) => pushApart(a, b, SPACING * bowl.radius, held)))
    for (const body of loose) keepInside(body, bowl)
  }
  let moving = false
  for (const body of loose) {
    const x = body.x - body.oldX
    const y = body.y - body.oldY
    const travelled = Math.hypot(x, y)
    if (travelled > MAX_TRAVEL) {
      body.oldX = body.x - (x / travelled) * MAX_TRAVEL
      body.oldY = body.y - (y / travelled) * MAX_TRAVEL
    }
    if (y < -MAX_RISE) body.oldY = body.y + MAX_RISE
    if (travelled < STILL) {
      body.x = body.oldX
      body.y = body.oldY
    } else moving = true
  }
  return moving
}

export function settle(seeds: number[], bowl: BowlSize): Body[] {
  const bodies = seeds.slice(0, MOST_BALLS).map((seed, i) => {
    const random = seeded(seed)
    const row = Math.floor(i / PER_ROW)
    const x = bowl.panel / 2 + ((i % PER_ROW) - 1 + (random() - 0.5) * 0.7) * SPACING * bowl.radius
    const y = bowl.floor - (row + 0.6 + random() * 0.3) * SPACING * bowl.radius
    return { x, y, oldX: x, oldY: y }
  })
  for (let step = 0; step < SETTLE_STEPS && tumble(bodies, bowl); step++);
  return bodies
}
