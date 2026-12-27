export type Site = [x: number, y: number, tiltX: number, tiltY: number]
export type Crumple = { outline: Float32Array<ArrayBuffer>; lobes: Site[]; creases: Site[]; facets: Site[]; grain: { x: number; y: number; angle: number; zoom: number }; delays: number[] }

type Spot = [x: number, y: number]

export const LOBES = 11
export const CREASES = 46
export const FACETS = 15
export const DELAYS = 8
export const OUTLINE_STEPS = 256

const TURN = Math.PI * 2
const RIM = 0.8
const FACET_COLUMNS = 3
const CURVE_STEPS = 12
const NARROWEST_LOBE = 0.35
const HASH_START = 2166136261
const HASH_PRIME = 16777619

export const mix = (a: number, b: number, t: number) => a + (b - a) * t

export function seedOf(id: string): number {
  return [...id].reduce((hash, letter) => Math.imul(hash ^ letter.charCodeAt(0), HASH_PRIME), HASH_START)
}

export function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

const polar = (angle: number, distance: number): Spot => [Math.cos(angle) * distance, Math.sin(angle) * distance]

function nearest(sites: Site[], [x, y]: Spot): number {
  const distances = sites.map((site) => (site[0] - x) ** 2 + (site[1] - y) ** 2)
  return distances.indexOf(Math.min(...distances))
}

function valleys(lobes: Site[]): number[] {
  const steps = Array.from({ length: OUTLINE_STEPS }, (_, i) => (i / OUTLINE_STEPS) * TURN)
  const owners = steps.map((angle) => nearest(lobes, polar(angle, RIM)))
  const kept: number[] = []
  for (const angle of steps.filter((_, i) => owners[i] !== owners.at(i - 1))) {
    const before = kept.at(-1) ?? -TURN
    if (angle - before >= NARROWEST_LOBE && (kept[0] ?? angle) + TURN - angle >= NARROWEST_LOBE) kept.push(angle)
  }
  return kept
}

function bulge(from: Spot, control: Spot, end: Spot): Spot[] {
  return Array.from({ length: CURVE_STEPS }, (_, i) => {
    const t = i / CURVE_STEPS
    return [0, 1].map((axis) => (1 - t) ** 2 * from[axis] + 2 * t * (1 - t) * control[axis] + t * t * end[axis]) as Spot
  })
}

function outlineOf(lobes: Site[], random: () => number): Float32Array<ArrayBuffer> {
  const angles = valleys(lobes)
  const points = angles.flatMap((angle, i) => {
    const width = ((angles[(i + 1) % angles.length] - angle + TURN) % TURN) || TURN
    const [from, end] = [polar(angle, RIM), polar(angle + width, RIM)]
    const height = RIM / Math.cos(Math.min(width / 2, 0.8)) + 0.04 + random() * 0.17
    if (random() < 0.6) return bulge(from, polar(angle + width / 2, height), end)
    const corner = polar(angle + width * mix(0.2, 0.35, random()), RIM + 0.06 + random() * 0.07)
    return [from, ...bulge(corner, polar(angle + width * 0.72, height), end)]
  })
  const around = points.map(([x, y]) => ({ angle: (Math.atan2(y, x) + TURN) % TURN, reach: Math.hypot(x, y) })).sort((a, b) => a.angle - b.angle)
  const outline = new Float32Array(OUTLINE_STEPS)
  for (let i = 0; i < OUTLINE_STEPS; i++) {
    const angle = (i / OUTLINE_STEPS) * TURN
    const next = around.findIndex((point) => point.angle > angle)
    const after = next < 0 ? { ...around[0], angle: around[0].angle + TURN } : around[next]
    const last = around[around.length - 1]
    const before = next < 0 ? last : next === 0 ? { ...last, angle: last.angle - TURN } : around[next - 1]
    outline[i] = mix(before.reach, after.reach, (angle - before.angle) / (after.angle - before.angle || 1))
  }
  return outline
}

function crumple(seed: number): Crumple {
  const random = seeded(seed)
  const tilt = (strength: number) => (random() - 0.5) * strength
  const ring = 6 + Math.floor(random() * 3)
  const start = random() * TURN
  const lobes: Site[] = [[tilt(0.36), tilt(0.36), tilt(0.62), tilt(0.62)]]
  if (random() < 0.55) lobes.push([...polar(start, 0.4), tilt(0.62), tilt(0.62)])
  for (let i = 0; i < ring; i++) lobes.push([...polar(start + ((i + tilt(0.6)) / ring) * TURN, 0.66 + random() * 0.22), tilt(0.62), tilt(0.62)])
  const outline = outlineOf(lobes, random)
  const rows = FACETS / FACET_COLUMNS
  return {
    outline,
    lobes,
    creases: Array.from({ length: CREASES }, () => [...polar(random() * TURN, Math.sqrt(random()) * 1.08), tilt(0.62), tilt(0.62)]),
    facets: Array.from({ length: FACETS }, (_, i) => [
      (((i % FACET_COLUMNS) + 0.5 + tilt(0.85)) / FACET_COLUMNS) * 2 - 1,
      ((Math.floor(i / FACET_COLUMNS) + 0.5 + tilt(0.85)) / rows) * 2 - 1,
      tilt(1),
      tilt(1),
    ]),
    grain: { x: random(), y: random(), angle: random() * TURN, zoom: mix(0.85, 1.25, random()) },
    delays: Array.from({ length: DELAYS }, random),
  }
}

const crumples = new Map<number, Crumple>()

export function crumpleOf(seed: number): Crumple {
  const known = crumples.get(seed) ?? crumple(seed)
  crumples.set(seed, known)
  return known
}
