import { seeded } from './crumple.ts'

export type Body = { x: number; y: number; oldX: number; oldY: number }
export type BowlSize = { width: number; height: number; radius: number; rim: number; shoulder: number }

export const BOWL_VIEW = { width: 393, neck: 80, rim: 20, rimReach: 157 }

const RADIUS = { share: 0.225, smallest: 62, largest: 110 }
const SPACING = 1.74
const OVER_SIDE = 0.5
const ROW_SHIFT = 0.25
const FILL = 0.7
const MOST_BALLS = 14
const GRAVITY = 3400
const FRAME_SECONDS = 1 / 60
const DAMPING = 0.97
const COLLISION_ROUNDS = 10
const SETTLE_STEPS = 260
const STILL = 0.15
const MAX_RISE = 3
const MAX_TRAVEL = 20

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x))

export function bowlOf(width: number, height: number): BowlSize {
  const scale = width / BOWL_VIEW.width
  return { width, height, radius: clamp(width * RADIUS.share, RADIUS.smallest, RADIUS.largest), rim: BOWL_VIEW.rim * scale, shoulder: BOWL_VIEW.neck * scale }
}

export function roomIn({ width, height, radius }: BowlSize): number {
  const area = (width + 2 * OVER_SIDE * radius) * height * FILL
  return clamp(Math.floor(area / (SPACING * radius) ** 2), 1, MOST_BALLS)
}

export function keepInside(body: Body, { width, height, radius, shoulder }: BowlSize) {
  const reach = body.y < shoulder ? (BOWL_VIEW.rimReach / BOWL_VIEW.width) * width - radius : width / 2 + OVER_SIDE * radius - radius
  body.x = clamp(body.x, width / 2 - Math.max(reach, 0), width / 2 + Math.max(reach, 0))
  body.y = Math.min(body.y, height - radius)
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
  const perRow = Math.max(1, Math.floor(bowl.width / (SPACING * bowl.radius)))
  const bodies = seeds.map((seed, i) => {
    const random = seeded(seed)
    const row = Math.floor(i / perRow)
    const x = ((i % perRow) + 0.2 + random() * 0.6 + (row % 2 ? ROW_SHIFT : -ROW_SHIFT)) * (bowl.width / perRow)
    const y = bowl.height - (row + 0.5 + random() * 0.3) * SPACING * bowl.radius
    return { x, y, oldX: x, oldY: y }
  })
  for (let step = 0; step < SETTLE_STEPS && tumble(bodies, bowl); step++);
  return bodies
}
