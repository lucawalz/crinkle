import { seeded } from './crumple.ts'

export type Body = { x: number; y: number; vx: number; vy: number }
export type BowlSize = { panel: number; height: number; reach: number; middle: number; radius: number; rim: number; floor: number }

export const GLASS = { rim: -0.86, floor: 0.84, neck: 0.66, neckHeight: 0.19 }

const REACH = { ofWidth: 0.402, largest: 230 }
const BUTTONS = 128
const GAP = 16
const GLASS_HEIGHT = 1.85
const RADIUS = 0.28
const SPACING = 1.74
export const MOST_BALLS = 8
const GRAVITY = 2600
const FRAME_SECONDS = 1 / 60
const SUBSTEPS = 4
const CONTACT_ROUNDS = 6
const FASTEST = 1500
const DRAG = 0.6
const FRICTION = 0.12
const SETTLE_STEPS = 260
const STILL = { speed: 12, travel: 0.1 }
const WALL = 0.99
const NECK_BELOW = -0.57
const PER_ROW = 3

export const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x))

export function bowlOf(width: number, height: number): BowlSize {
  const room = Math.max(height - BUTTONS, 0)
  const reach = Math.max(Math.min(width * REACH.ofWidth, room / GLASS_HEIGHT, REACH.largest), 60)
  const middle = Math.max(room / 2, reach * 0.95)
  return { panel: 2 * reach + GAP, height, reach, middle, radius: reach * RADIUS, rim: middle + GLASS.rim * reach, floor: middle + GLASS.floor * reach }
}

type Push = { x: number; y: number }

export function keepInside(body: Body, { panel, reach, middle, radius, floor }: BowlSize): Push | undefined {
  const { x, y } = body
  const center = panel / 2
  body.y = Math.min(body.y, floor - radius)
  if (body.y < middle + NECK_BELOW * reach) {
    const room = GLASS.neck * reach - radius
    body.x = clamp(body.x, center - room, center + room)
  } else {
    const far = Math.hypot(body.x - center, body.y - middle)
    const room = WALL * reach - radius
    if (far > room) {
      body.x = center + ((body.x - center) / far) * room
      body.y = middle + ((body.y - middle) / far) * room
    }
  }
  const moved = Math.hypot(body.x - x, body.y - y)
  return moved ? { x: (body.x - x) / moved, y: (body.y - y) / moved } : undefined
}

function pushApart(a: Body, b: Body, spacing: number, held?: Body): Push | undefined {
  const x = b.x - a.x
  const y = b.y - a.y
  const gap = Math.hypot(x, y) || 0.01
  const overlap = spacing - gap
  if (overlap <= 0) return
  const share = a === held ? 0 : b === held ? 1 : 0.5
  const away = { x: x / gap, y: y / gap }
  a.x -= away.x * overlap * share
  a.y -= away.y * overlap * share
  b.x += away.x * overlap * (1 - share)
  b.y += away.y * overlap * (1 - share)
  return away
}

function calmContact(a: Body, b: Body | undefined, away: Push, held?: Body) {
  const x = (b?.vx ?? 0) - a.vx
  const y = (b?.vy ?? 0) - a.vy
  const apart = x * away.x + y * away.y
  const slowX = apart * away.x + (x - apart * away.x) * FRICTION
  const slowY = apart * away.y + (y - apart * away.y) * FRICTION
  const share = a === held ? 0 : !b || b === held ? 1 : 0.5
  a.vx += slowX * share
  a.vy += slowY * share
  if (!b) return
  b.vx -= slowX * (1 - share)
  b.vy -= slowY * (1 - share)
}

export function tumble(solid: Body[], bowl: BowlSize, held?: Body, seconds = FRAME_SECONDS): boolean {
  const loose = solid.filter((body) => body !== held)
  const pairs = solid.flatMap((a, i) => solid.slice(i + 1).map((b) => [a, b] as const))
  const started = loose.map(({ x, y }) => ({ x, y }))
  const time = seconds / SUBSTEPS
  for (let step = 0; step < SUBSTEPS; step++) {
    const before = loose.map((body) => {
      const { x, y } = body
      body.vx *= 1 - DRAG * time
      body.vy = body.vy * (1 - DRAG * time) + GRAVITY * time
      const slower = Math.min(1, FASTEST / Math.hypot(body.vx, body.vy))
      body.x += body.vx * slower * time
      body.y += body.vy * slower * time
      return { x, y }
    })
    const touching = new Map<readonly [Body, Body], Push>()
    const leaning = new Map<Body, Push>()
    for (let round = 0; round < CONTACT_ROUNDS; round++) {
      for (const pair of pairs) {
        const away = pushApart(...pair, SPACING * bowl.radius, held)
        if (away) touching.set(pair, away)
      }
      for (const body of loose) {
        const away = keepInside(body, bowl)
        if (away) leaning.set(body, away)
      }
    }
    loose.forEach((body, i) => {
      body.vx = (body.x - before[i].x) / time
      body.vy = (body.y - before[i].y) / time
    })
    for (const [[a, b], away] of touching) calmContact(a, b, away, held)
    for (const [body, away] of leaning) calmContact(body, undefined, away)
  }
  const still = loose.every(({ x, y, vx, vy }, i) => Math.hypot(vx, vy) < STILL.speed && Math.hypot(x - started[i].x, y - started[i].y) < STILL.travel)
  if (still) for (const body of loose) body.vx = body.vy = 0
  return !still
}

const MOST_PILES = 100
const piles = new Map<string, Body[]>()

export function settle(seeds: number[], bowl: BowlSize): Body[] {
  const key = JSON.stringify([seeds, bowl])
  const bodies = piles.get(key) ?? drop(seeds, bowl)
  if (piles.size >= MOST_PILES) piles.clear()
  piles.set(key, bodies)
  return bodies.map((body) => ({ ...body }))
}

function drop(seeds: number[], bowl: BowlSize): Body[] {
  const bodies = seeds.slice(0, MOST_BALLS).map((seed, i) => {
    const random = seeded(seed)
    const row = Math.floor(i / PER_ROW)
    const x = bowl.panel / 2 + ((i % PER_ROW) - 1 + (random() - 0.5) * 0.7) * SPACING * bowl.radius
    const y = bowl.floor - (row + 0.6 + random() * 0.3) * SPACING * bowl.radius
    return { x, y, vx: 0, vy: 0 }
  })
  for (let step = 0; step < SETTLE_STEPS && tumble(bodies, bowl); step++);
  return bodies
}
