export const PAPER = { width: 180, height: 192 }
export const BALL_RADIUS = 25
export const FOLDS = 24
export const SHAPE_COUNT = 4

const MESH = { columns: 150, rows: 160 }
const MESH_SEED = 7
const FOLD_OVERLAP = 4
const EXTENT_STEPS = 80
const SAMPLE_STEPS = 12
const MAX_DENSITY = 3
const INK_DENSITY = 6
const CREAM = [1, 0.97, 0.9]
const INK = { line: '#b04a20', text: '#4a3226' }
const TITLE = { size: 15.5, smallest: 6, leading: 1.2, width: 144, height: 100, middle: 101 }
const AUTHOR = { size: 8, baseline: 174 }
const SHADOW_PASSES = [1, 0]
const UNIFORMS = ['folds', 'lifts', 'angles', 'view', 'place', 'turn', 'relief', 'shadow', 'size', 'tint', 'open'] as const

type Vector = number[]
type Fold = { normal: Vector; at: number; lift: Vector }
export type Shape = { folds: Fold[]; extents: number[] }
export type Pose = { shape: Shape; x: number; y: number; turn: number; open: number; scale: number }

export type Painter = {
  canvas: HTMLCanvasElement
  resize: (width: number, height: number) => void
  print: (title: string, author: string) => void
  paint: (pose: Pose, shadow?: boolean) => void
  clear: () => void
}

export const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const ease = (t: number) => t * t * (3 - 2 * t)
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: Vector) => a.map((x) => x / (Math.hypot(...a) || 1))

function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

function foldAngle(k: number, open: number): number {
  const unfolded = (open * (FOLDS - 1 + FOLD_OVERLAP) - (FOLDS - 1 - k)) / FOLD_OVERLAP
  return Math.PI * (1 - ease(clamp(unfolded, 0, 1)))
}

function foldPoint(start: Vector, folds: Fold[], open: number): Vector {
  let point = start
  folds.forEach(({ normal, at, lift }, k) => {
    const beyond = Math.max(0, dot(point, normal) - at)
    if (!beyond) return
    const angle = foldAngle(k, open)
    const along = (Math.cos(angle) - 1) * beyond
    const up = Math.sin(angle) * beyond
    point = point.map((x, i) => x + along * normal[i] + up * lift[i])
  })
  return point
}

function crumple(random: () => number): Shape {
  const steps = Array.from({ length: SAMPLE_STEPS + 1 }, (_, i) => i / SAMPLE_STEPS - 0.5)
  const samples = steps.flatMap((x) => steps.map((y) => [x * PAPER.width, y * PAPER.height, 0]))
  let points = samples
  const folds: Fold[] = []
  while (folds.length < FOLDS) {
    const farthest = points.reduce((best, p) => (Math.hypot(...p) > Math.hypot(...best) ? p : best))
    const normal = unit(unit(farthest).map((x) => x + (random() - 0.5) * 0.9))
    const at = Math.max(BALL_RADIUS * 0.82, dot(farthest, normal) * mix(0.5, 0.68, random()))
    const base = Math.abs(normal[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]
    const side = random() < 0.5 ? -1 : 1
    const lift = unit(base.map((x, i) => (x - dot(base, normal) * normal[i]) * side))
    const fold = { normal, at, lift }
    folds.push(fold)
    points = points.map((p) => foldPoint(p, [fold], -1))
  }
  const extents: number[] = []
  for (let i = 0; i <= EXTENT_STEPS; i++) {
    const reach = Math.max(
      ...samples.map((p) => {
        const [x, y] = foldPoint(p, folds, i / EXTENT_STEPS)
        return Math.hypot(x, y)
      }),
    )
    extents.push(Math.max(reach, extents.at(-1) ?? 0))
  }
  return { folds, extents }
}

const shapes: Shape[] = []

export function shapeOf(ball: number): Shape {
  const index = ball % SHAPE_COUNT
  return (shapes[index] ??= crumple(seeded(index + 1)))
}

export function openFor({ extents }: Shape, drag: number, ballScale: number, sheetScale: number): number {
  const reach = extents.map((extent, i) => extent * mix(ballScale, sheetScale, i / EXTENT_STEPS))
  const full = reach[EXTENT_STEPS] - reach[0]
  const wanted = reach[0] + (drag * full) / (full - 12)
  const index = reach.findIndex((x) => x >= wanted)
  if (index < 0) return 1
  const before = reach[index - 1] ?? 0
  return Math.max(0, index - (reach[index] - wanted) / Math.max(reach[index] - before, 0.01)) / EXTENT_STEPS
}

const VERTEX_SHADER = `#version 300 es
  precision highp float;
  in vec3 spot;
  uniform vec4 folds[${FOLDS}]; uniform vec3 lifts[${FOLDS}]; uniform float angles[${FOLDS}];
  uniform vec2 view, place; uniform float turn, relief, shadow, size;
  out vec3 model; out vec2 page;
  void main() {
    page = spot.xy / vec2(${PAPER.width}., ${PAPER.height}.) + .5;
    vec3 p = vec3(spot.xy, spot.z * relief);
    for (int k = 0; k < ${FOLDS}; k++) {
      float beyond = max(0., dot(p, folds[k].xyz) - folds[k].w);
      p += beyond * ((cos(angles[k]) - 1.) * folds[k].xyz + sin(angles[k]) * lifts[k]);
    }
    model = p;
    vec2 flatSpot = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * p.xy * size / (1. - p.z / 1100.);
    flatSpot += place + shadow * vec2(4., 7.);
    gl_Position = vec4(flatSpot / view * vec2(2., -2.) + vec2(-1., 1.), shadow > 0. ? .9 : -p.z / 400., 1.);
  }`

const FRAGMENT_SHADER = `#version 300 es
  precision highp float;
  in vec3 model; in vec2 page;
  uniform sampler2D ink; uniform vec3 tint; uniform float shadow, open;
  out vec4 color;
  void main() {
    if (shadow > 0.) { color = vec4(.2, .07, .02, 1.) * .3; color.rgb *= .3; return; }
    vec3 normal = normalize(cross(dFdx(model), dFdy(model)));
    if (normal.z < 0.) normal = -normal;
    float light = mix(.62, .5, open) + mix(.42, .66, open) * max(0., dot(normal, normalize(vec3(-.45, -.6, .75))));
    light *= mix(mix(.8, 1.1, smoothstep(6., ${BALL_RADIUS}., length(model))), 1., smoothstep(0., .5, open));
    vec4 print = gl_FrontFacing ? texture(ink, page) * smoothstep(.05, .35, open) : vec4(0.);
    color = vec4((tint * (1. - print.a) + print.rgb) * light, 1.);
  }`

function relief(columns: number, rows: number, random: () => number) {
  const heights = Array.from({ length: (columns + 2) * (rows + 2) }, () => random() - 0.5)
  const flips = heights.map(() => random() < 0.5)
  return (u: number, v: number) => {
    const x = clamp(u, 0, 0.999) * columns
    const y = clamp(v, 0, 0.999) * rows
    const cell = Math.floor(y) * (columns + 2) + Math.floor(x)
    const flipped = flips[cell]
    const fx = flipped ? 1 - (x % 1) : x % 1
    const fy = y % 1
    const corners = [heights[cell], heights[cell + 1], heights[cell + columns + 2], heights[cell + columns + 3]]
    const [a, b, c, d] = flipped ? [corners[1], corners[0], corners[3], corners[2]] : corners
    return fx + fy < 1 ? a + (b - a) * fx + (c - a) * fy : d + (c - d) * (1 - fx) + (b - d) * (1 - fy)
  }
}

function sheetMesh(): { spots: Float32Array<ArrayBuffer>; order: Uint16Array<ArrayBuffer> } {
  const random = seeded(MESH_SEED)
  const coarse = relief(5, 6, random)
  const fine = relief(12, 13, random)
  const spots: number[] = []
  const order: number[] = []
  for (let j = 0; j <= MESH.rows; j++) {
    for (let i = 0; i <= MESH.columns; i++) {
      const u = i / MESH.columns
      const v = j / MESH.rows
      const bentU = u + 0.05 * Math.sin(v * 9 + 1) + 0.03 * Math.sin(v * 23)
      const bentV = v + 0.05 * Math.sin(u * 8) + 0.03 * Math.sin(u * 19 + 2)
      spots.push((u - 0.5) * PAPER.width, (v - 0.5) * PAPER.height, coarse(bentU, bentV) * 12 + fine(bentU, bentV) * 4)
      if (i < MESH.columns && j < MESH.rows) {
        const a = j * (MESH.columns + 1) + i
        const b = a + MESH.columns + 1
        order.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
  }
  return { spots: new Float32Array(spots), order: new Uint16Array(order) }
}

function fitTitle(pen: CanvasRenderingContext2D, title: string, font: string): { lines: string[]; leading: number } {
  for (let size = TITLE.size; ; size--) {
    pen.font = `700 ${size}px ${font}`
    const lines: string[] = []
    for (const word of title.trim().split(/\s+/)) {
      const longer = `${lines.at(-1) ?? ''} ${word}`.trim()
      if (lines.length && pen.measureText(longer).width <= TITLE.width) lines[lines.length - 1] = longer
      else lines.push(word)
    }
    const leading = size * TITLE.leading
    const fits = lines.length * leading <= TITLE.height && lines.every((line) => pen.measureText(line).width <= TITLE.width)
    if (fits || size <= TITLE.smallest) return { lines, leading }
  }
}

function drawInk(title: string, author: string): HTMLCanvasElement {
  const sheet = document.createElement('canvas')
  sheet.width = PAPER.width * INK_DENSITY
  sheet.height = PAPER.height * INK_DENSITY
  const pen = sheet.getContext('2d')!
  const style = getComputedStyle(document.documentElement)
  pen.scale(INK_DENSITY, INK_DENSITY)
  pen.fillStyle = INK.line
  pen.fillRect(18, 21.6, PAPER.width - 36, 1.2)
  pen.fillStyle = INK.text
  pen.textAlign = 'center'
  const { lines, leading } = fitTitle(pen, title, style.getPropertyValue('--slab'))
  lines.forEach((line, i) => pen.fillText(line, PAPER.width / 2, TITLE.middle + (i - (lines.length - 1) / 2) * leading, TITLE.width))
  pen.font = `${AUTHOR.size}px ${style.getPropertyValue('--serif')}`
  pen.fillText(author, PAPER.width / 2, AUTHOR.baseline, TITLE.width)
  return sheet
}

export function createPainter(): Painter | null {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true })
  if (!gl) return null
  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
  ] as const) {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  const at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]))

  const { spots, order } = sheetMesh()
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, spots, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW)
  const spot = gl.getAttribLocation(program, 'spot')
  gl.enableVertexAttribArray(spot)
  gl.vertexAttribPointer(spot, 3, gl.FLOAT, false, 0, 0)
  gl.enable(gl.DEPTH_TEST)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)

  const clear = () => gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  const print = (title: string, author: string) => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawInk(title, author))
    gl.generateMipmap(gl.TEXTURE_2D)
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.generateMipmap(gl.TEXTURE_2D)

  return {
    canvas,
    clear,
    print,
    resize(width, height) {
      const density = Math.min(devicePixelRatio || 1, MAX_DENSITY)
      canvas.width = width * density
      canvas.height = height * density
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.uniform2f(at.view, width, height)
    },
    paint({ shape: { folds }, x, y, turn, open, scale }, shadow = true) {
      clear()
      gl.uniform4fv(at.folds, folds.flatMap((fold) => [...fold.normal, fold.at]))
      gl.uniform3fv(at.lifts, folds.flatMap((fold) => fold.lift))
      gl.uniform1fv(at.angles, folds.map((_, k) => foldAngle(k, open)))
      gl.uniform2f(at.place, x, y)
      gl.uniform1f(at.turn, turn)
      gl.uniform1f(at.open, open)
      gl.uniform1f(at.size, scale)
      gl.uniform1f(at.relief, mix(1, 0.42, ease(open)))
      gl.uniform3fv(at.tint, CREAM)
      for (const pass of shadow ? SHADOW_PASSES : [0]) {
        gl.uniform1f(at.shadow, pass)
        gl.drawElements(gl.TRIANGLES, order.length, gl.UNSIGNED_SHORT, 0)
      }
    },
  }
}
