import { mix, seeded } from './crumple.ts'
import { foldsOf, shadeFolds, SMOOTHED, traceFace, type Folds, type Spot } from './folds.ts'
import { channels, drawPaper, PAPERS, SPRITE_SHARE, type PaperColor } from './paper.ts'

export type Pose = { x: number; y: number; open: number; radius: number }
type Print = { seed: number; color: PaperColor; image: HTMLCanvasElement; isPage?: boolean }
type Printed = Print & { folds: Folds; blank: HTMLCanvasElement; wrinkles: HTMLCanvasElement }

export type Unfolder = {
  canvas: HTMLCanvasElement
  resize: () => void
  hold: (ball: CanvasImageSource) => void
  print: (print: Print) => void
  paint: (pose: Pose) => void
  clear: () => void
}

const SQUASHED = [[1.1, 0.86], [0.92, 1.12]]
const SHEETS = [
  { across: 0.47, down: 0.27, rough: 0.13, turn: 18, ink: 0, smooth: 0, round: true },
  { across: 0.56, down: 0.39, rough: 0.17, turn: -12, ink: 0, smooth: 0 },
  { across: 0.71, down: 0.58, rough: 0.12, turn: 8, ink: 0.3, smooth: 0 },
  { across: 0.84, down: 0.76, rough: 0.08, turn: -5, ink: 1, smooth: 0.25 },
  { across: 0.93, down: 0.91, rough: 0.045, turn: 2.5, ink: 1, smooth: 0.5 },
  { across: 0.985, down: 0.985, rough: 0.016, turn: 0, ink: 1, smooth: 0.8 },
]
export const POSES = SQUASHED.length + SHEETS.length
const WAVER = 0.5
const DENT = { across: 0.2, down: 0.1 }
const MAX_DENSITY = 2
const OUTLINE = 4
const INK = '#111'
const SHADOW = { x: 12, y: 20, blur: 26, color: 'rgb(11 26 51 / 0.32)' }
const WRINKLES = { strength: 1.5, most: 130, alpha: 0.8, dark: 30 }
const PAGE_FOLDS_LEFT = 0.1
const SEAM = { solid: 1.2, sheer: 0.2 }

export const poseOf = (open: number) => Math.min(POSES - 1, Math.floor(open * POSES))

export function sheetAt({ seed, spots, rim }: Folds, pose: number, { x, y }: Pick<Pose, 'x' | 'y'>, width: number, height: number): Spot[] {
  const { across, down, rough, turn, round } = SHEETS[pose - SQUASHED.length]
  const steady = seeded(seed)
  const angle = ((steady() < 0.5 ? -turn : turn) * Math.PI) / 180
  const waver = seeded(seed + pose)
  const share = pose / (POSES - 1)
  const [middleX, middleY] = [mix(x, width / 2, share), mix(y, height / 2, share)]
  return spots.map(([u, v], i) => {
    const [first, second] = [steady(), steady()]
    const inset = i < rim ? 1 - rough * first * (1 + (waver() - 0.5) * WAVER) : 1
    const curl = round ? Math.max(Math.abs(u), Math.abs(v)) / (Math.hypot(u, v) || 1) : 1
    const dent = i < rim ? [0, 0] : [(first * 2 - 1) * rough * DENT.across * across * width, (second * 2 - 1) * rough * DENT.down * down * height]
    const spotX = ((u * across * width) / 2) * inset * curl + dent[0]
    const spotY = ((v * down * height) / 2) * inset * curl + dent[1]
    return [middleX + spotX * Math.cos(angle) - spotY * Math.sin(angle), middleY + spotX * Math.sin(angle) + spotY * Math.cos(angle)]
  })
}

function wrinklesOf(blank: HTMLCanvasElement, fill: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = innerWidth
  canvas.height = innerHeight
  const pen = canvas.getContext('2d')!
  pen.drawImage(blank, 0, 0, canvas.width, canvas.height)
  const pixels = pen.getImageData(0, 0, canvas.width, canvas.height)
  const { data } = pixels
  const plain = channels(fill).reduce((sum, part) => sum + part * 255, 0)
  for (let i = 0; i < data.length; i += 4) {
    const light = data[i] + data[i + 1] + data[i + 2] - plain
    data.fill(light > 0 ? 255 : WRINKLES.dark, i, i + 3)
    data[i + 3] = Math.min(WRINKLES.most, Math.abs(light) * WRINKLES.strength)
  }
  pen.putImageData(pixels, 0, 0)
  return canvas
}

function grown(corners: Spot[], by: number): Spot[] {
  const [x, y] = [0, 1].map((axis) => corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length)
  return corners.map((corner) => {
    const scale = 1 + by / (Math.hypot(corner[0] - x, corner[1] - y) || 1)
    return [x + (corner[0] - x) * scale, y + (corner[1] - y) * scale]
  })
}

function stretch([[ax, ay], [bx, by], [cx, cy]]: Spot[], to: Spot[]): [number, number, number, number, number, number] {
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
  const [x, y] = [0, 1].map((axis) => {
    const [a, b, c] = to.map((corner) => corner[axis])
    const across = ((b - a) * (cy - ay) - (c - a) * (by - ay)) / area
    const down = ((c - a) * (bx - ax) - (b - a) * (cx - ax)) / area
    return [across, down, a - across * ax - down * ay]
  })
  return [x[0], y[0], x[1], y[1], x[2], y[2]]
}

export function createUnfolder(): Unfolder | null {
  if (typeof WebGL2RenderingContext === 'undefined') return null
  const canvas = document.createElement('canvas')
  const layer = document.createElement('canvas')
  const pen = canvas.getContext('2d')
  const layerPen = layer.getContext('2d')
  if (!pen || !layerPen) return null
  let ball: CanvasImageSource | undefined
  let printed: Printed | undefined
  let shown = ''

  function wipe() {
    pen!.save()
    pen!.resetTransform()
    pen!.clearRect(0, 0, canvas.width, canvas.height)
    pen!.restore()
  }

  function spread(image: HTMLCanvasElement, { faces, spots }: Folds, at: Spot[], alpha: number, seam: number, blend: GlobalCompositeOperation = 'source-over') {
    if (!alpha) return
    layerPen!.clearRect(0, 0, innerWidth, innerHeight)
    for (const { corners } of faces) {
      const goal = corners.map((i) => at[i])
      const source = corners.map((i): Spot => [((spots[i][0] + 1) / 2) * innerWidth, ((spots[i][1] + 1) / 2) * innerHeight])
      layerPen!.save()
      traceFace(layerPen!, grown(goal, seam))
      layerPen!.clip()
      layerPen!.transform(...stretch(source, goal))
      layerPen!.drawImage(image, 0, 0, innerWidth, innerHeight)
      layerPen!.restore()
    }
    pen!.save()
    pen!.globalAlpha = alpha
    pen!.globalCompositeOperation = blend
    pen!.drawImage(layer, 0, 0, innerWidth, innerHeight)
    pen!.restore()
  }

  function paintSheet({ folds, color, blank, wrinkles, image, isPage }: Printed, pose: number, place: Pose) {
    const { ink, smooth } = SHEETS[pose - SQUASHED.length]
    const at = sheetAt(folds, pose, place, innerWidth, innerHeight)
    const { fill, deep } = PAPERS[color]
    const edge = folds.outline.map((i) => at[i])
    pen!.save()
    pen!.shadowColor = SHADOW.color
    pen!.shadowBlur = SHADOW.blur * canvas.width / innerWidth
    pen!.shadowOffsetX = SHADOW.x * canvas.width / innerWidth
    pen!.shadowOffsetY = SHADOW.y * canvas.width / innerWidth
    traceFace(pen!, edge)
    pen!.fillStyle = fill
    pen!.fill()
    pen!.restore()

    pen!.save()
    traceFace(pen!, edge)
    pen!.clip()
    if (isPage || ink < 1) spread(blank, folds, at, 1, SEAM.solid)
    spread(image, folds, at, ink, SEAM.solid, isPage ? 'multiply' : 'source-over')
    if (isPage) spread(image, folds, at, smooth, SEAM.solid)
    spread(wrinkles, folds, at, WRINKLES.alpha * (1 - smooth), SEAM.sheer)
    shadeFolds(pen!, folds, at, deep, isPage ? mix(1, PAGE_FOLDS_LEFT, smooth) : (1 - smooth) * (1 - SMOOTHED * ink))
    pen!.restore()

    traceFace(pen!, edge)
    pen!.lineJoin = 'round'
    pen!.lineWidth = OUTLINE
    pen!.strokeStyle = INK
    pen!.stroke()
  }

  return {
    canvas,
    resize() {
      const density = Math.min(devicePixelRatio || 1, MAX_DENSITY)
      for (const [surface, brush] of [[canvas, pen], [layer, layerPen]] as const) {
        surface.width = Math.round(innerWidth * density)
        surface.height = Math.round(innerHeight * density)
        brush.setTransform(density, 0, 0, density, 0, 0)
      }
      shown = ''
    },
    hold(sprite) {
      ball = sprite
      printed = undefined
      shown = ''
    },
    print(print) {
      const blank = document.createElement('canvas')
      drawPaper(blank, print.seed, print.color, '', { width: innerWidth, height: innerHeight, fold: innerHeight })
      printed = { ...print, folds: foldsOf(print.seed), blank, wrinkles: wrinklesOf(blank, PAPERS[print.color].fill) }
      shown = ''
    },
    clear() {
      wipe()
      shown = ''
    },
    paint(place) {
      const { x, y, open, radius } = place
      const pose = printed && open > 0 ? poseOf(open) : -1
      const next = [pose, x, y, radius].join()
      if (next === shown) return
      shown = next
      wipe()
      if (printed && pose >= SQUASHED.length) return paintSheet(printed, pose, place)
      if (!ball) return
      const [across, down] = (SQUASHED[pose] ?? [1, 1]).map((scale) => scale * radius * SPRITE_SHARE)
      pen.drawImage(ball, x - across, y - down, 2 * across, 2 * down)
    },
  }
}

let shared: Unfolder | null | undefined

export const unfolder = () => (shared ??= createUnfolder())
