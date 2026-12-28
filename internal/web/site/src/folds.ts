import { seeded } from './crumple.ts'

export type Spot = [x: number, y: number]
type Tone = 'lit' | 'plain' | 'dim' | 'dark'
export type Folds = { seed: number; spots: Spot[]; rim: number; outline: number[]; faces: { corners: number[]; tone: Tone }[] }

const FAR = 20
const BORDER = { across: 3, down: 5, wander: 0.14 }
const INSIDE = { columns: 3, rows: 6, reach: 0.93, wander: 0.26 }
const SHEET = { width: 402, height: 760 }
const SUN = [0.57, 0.82]
const TONES: [above: number, tone: Tone][] = [[0.32, 'lit'], [-0.2, 'plain'], [-0.65, 'dim'], [-Infinity, 'dark']]
const LIT = 0.42
const SHADES = { dim: 0.3, dark: 0.6 }
export const SMOOTHED = 0.2

function triangulate(spots: Spot[]): number[][] {
  const all: Spot[] = [...spots, [-FAR, -FAR], [FAR, -FAR], [0, FAR]]
  const around = (corners: number[]) => {
    const [[ax, ay], [bx, by], [cx, cy]] = corners.map((i) => all[i])
    const twice = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    const [a, b, c] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy]
    const x = (a * (by - cy) + b * (cy - ay) + c * (ay - by)) / twice
    const y = (a * (cx - bx) + b * (ax - cx) + c * (bx - ax)) / twice
    return { corners, x, y, reach: (ax - x) ** 2 + (ay - y) ** 2, empty: Math.abs(twice) < 1e-6 }
  }
  let faces = [around([spots.length, spots.length + 1, spots.length + 2])]
  spots.forEach(([x, y], i) => {
    const hit = faces.filter((face) => (face.x - x) ** 2 + (face.y - y) ** 2 < face.reach)
    const rim = new Map<string, number[]>()
    for (const { corners: [a, b, c] } of hit) {
      for (const edge of [[a, b], [b, c], [c, a]]) {
        const key = edge.toSorted((one, other) => one - other).join()
        if (!rim.delete(key)) rim.set(key, edge)
      }
    }
    faces = [...faces.filter((face) => !hit.includes(face)), ...[...rim.values()].map(([a, b]) => around([a, b, i])).filter(({ empty }) => !empty)]
  })
  return faces.map(({ corners }) => corners).filter((corners) => corners.every((i) => i < spots.length))
}

function creases(seed: number): Folds {
  const random = seeded(seed)
  const spread = (strength: number) => (random() - 0.5) * 2 * strength
  const along = (count: number) => Array.from({ length: count }, (_, i) => ((i + 1) / (count + 1)) * 2 - 1 + spread(BORDER.wander))
  const spots: Spot[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  for (const side of [-1, 1]) spots.push(...along(BORDER.across).map((x): Spot => [x, side]), ...along(BORDER.down).map((y): Spot => [side, y]))
  const rim = spots.length
  const { columns, rows, reach, wander } = INSIDE
  for (let i = 0; i < columns * rows; i++) {
    const [column, row] = [i % columns, Math.floor(i / columns)]
    spots.push([(((column + 0.5) / columns) * 2 - 1) * reach + spread(wander), (((row + 0.5) / rows) * 2 - 1) * reach + spread((wander * columns) / rows)])
  }
  const heights = spots.map(() => random())
  const size = Math.sqrt((SHEET.width * SHEET.height) / (columns * rows))
  const faces = triangulate(spots).map((corners) => {
    const [[ax, ay], [bx, by], [cx, cy]] = corners.map((i) => [(spots[i][0] * SHEET.width) / 2, (spots[i][1] * SHEET.height) / 2])
    const [a, b, c] = corners.map((i) => heights[i])
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    const slope = [((b - a) * (cy - ay) - (c - a) * (by - ay)) / area, ((c - a) * (bx - ax) - (b - a) * (cx - ax)) / area]
    const light = (slope[0] * SUN[0] + slope[1] * SUN[1]) * size
    return { corners, tone: TONES.find(([above]) => light > above)![1] }
  })
  const angle = (i: number) => Math.atan2(spots[i][1], spots[i][0])
  return { seed, spots, rim, faces, outline: Array.from({ length: rim }, (_, i) => i).sort((a, b) => angle(a) - angle(b)) }
}

const known = new Map<number, Folds>()

export function foldsOf(seed: number): Folds {
  const folds = known.get(seed) ?? creases(seed)
  known.set(seed, folds)
  return folds
}

export function traceFace(pen: CanvasRenderingContext2D, corners: Spot[]) {
  pen.beginPath()
  for (const [x, y] of corners) pen.lineTo(x, y)
  pen.closePath()
}

export function shadeFolds(pen: CanvasRenderingContext2D, folds: Folds, spots: Spot[], deep: string, strength: number) {
  pen.save()
  for (const { corners, tone } of folds.faces) {
    if (tone === 'plain') continue
    pen.globalAlpha = (tone === 'lit' ? LIT : SHADES[tone]) * strength
    pen.fillStyle = tone === 'lit' ? '#fff' : deep
    traceFace(pen, corners.map((i) => spots[i]))
    pen.fill()
  }
  pen.restore()
}
