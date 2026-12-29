import { CREASES, crumpleOf, LOBES, OUTLINE_STEPS, type Crumple, type Site } from './crumple.ts'
import { foldsOf, shadeFolds, SMOOTHED, type Spot } from './folds.ts'
import { JARS, type Jar, type Paper, type Tone } from './jars.ts'
import folds from './paper/folds.webp'

export type PaperColor = `${Jar['id']} ${Tone}` | 'start'
type Pose = { x: number; y: number; open: number; radius: number }
export type Sheet = { width: number; height: number; fold: number }

const START_PAPER: Paper = { fill: '#fbf6ea', deep: '#a99c84', ink: '#000000' }

export const PAPERS = { start: START_PAPER, ...Object.fromEntries(JARS.flatMap(({ id, papers }) => [[`${id} light`, papers.light], [`${id} dark`, papers.dark]])) } as Record<PaperColor, Paper>

const MAX_DENSITY = 2
const LONGEST_SIDE = 4096
const TITLE = { size: 74, smallest: 32, leading: 0.92, left: 24, top: 112, room: 0.5 }
const WHOLE_SCREEN = new Float32Array([-1, -1, 3, -1, -1, 3])
const UNITS = { folds: 0, outline: 1, ink: 2 }
const UNIFORMS = ['view', 'place', 'radius', 'open', 'sheet', 'fold', 'fill', 'deep', 'lobes', 'lobeCount', 'creases', 'grain', 'sheetGrain', 'density', 'printed', ...(Object.keys(UNITS) as (keyof typeof UNITS)[])] as const

type Painter = {
  canvas: HTMLCanvasElement
  resize: (width: number, height: number) => void
  print: (title: string, sheet: Sheet, color: PaperColor) => void
  paint: (ball: Crumple, sheet: Crumple, pose: Pose, size: Sheet, color: PaperColor, printed: boolean) => void
  clear: () => void
}

export const ease = (t: number) => t * t * (3 - 2 * t)

const VERTEX_SHADER = `#version 300 es
  in vec2 spot;
  void main() { gl_Position = vec4(spot, 0., 1.); }`

const FRAGMENT_SHADER = `#version 300 es
  precision highp float;
  uniform vec2 view, place, sheet; uniform float radius, open, fold, density, printed;
  uniform vec3 fill, deep; uniform vec4 grain, sheetGrain;
  uniform vec4 lobes[${LOBES}], creases[${CREASES}]; uniform int lobeCount;
  uniform sampler2D folds, outline, ink;
  out vec4 color;
  const float TURN = 6.2831853;
  const vec3 SUN = vec3(-.46, -.66, .6);

  float around(float angle) {
    float at = fract(angle / TURN) * ${OUTLINE_STEPS}.;
    int i = int(at);
    return mix(texelFetch(outline, ivec2(i % ${OUTLINE_STEPS}, 0), 0).r, texelFetch(outline, ivec2((i + 1) % ${OUTLINE_STEPS}, 0), 0).r, fract(at));
  }
  float flatReach(vec2 way) {
    vec2 room = vec2(sheet.x * .5, way.y > 0. ? sheet.y - fold * .5 : fold * .5);
    return min(room.x / max(abs(way.x), 1e-4), room.y / max(abs(way.y), 1e-4));
  }
  float reach(vec2 way, float angle) { return mix(around(angle) * radius, flatReach(way), open); }
  float edge(vec2 p) {
    float far = length(p);
    vec2 way = p / max(far, 1e-3);
    return far - reach(way, atan(way.y, way.x));
  }
  vec2 wrinkle(vec2 at, vec4 of) {
    float c = cos(of.z), s = sin(of.z);
    vec2 n = texture(folds, mat2(c, -s, s, c) * at * of.w + of.xy).rg * 2. - 1.;
    return vec2(n.x * c + n.y * s, n.x * s - n.y * c);
  }
  void main() {
    vec2 p = vec2(gl_FragCoord.x, view.y * density - gl_FragCoord.y) / density - place;
    float beyond = edge(p);
    float closed = 1. - smoothstep(.75, 1., open);
    float line = .025 * radius * closed;
    vec4 shadow = vec4(0.);
    if (beyond > line - 1.) {
      vec2 drop = vec2(.06, .11) * radius;
      float shade = .42 * (1. - smoothstep(-.12 * radius, .14 * radius, edge(p - drop)));
      shadow = vec4(vec3(.043, .1, .2) * shade, shade);
    }
    if (beyond > line + 1.) {
      color = shadow;
      return;
    }
    float far = length(p);
    vec2 way = p / max(far, 1e-3);
    float angle = atan(way.y, way.x);
    float whole = reach(way, angle);
    float within = min(far / whole, 1.);
    float flatness = smoothstep(0., 1., clamp(open * 1.7 - within * .7, 0., 1.));
    vec2 ball = way * within * around(angle);
    vec2 page = way * within * flatReach(way);

    vec2 rough = wrinkle(ball, grain);
    vec2 bent = ball + rough * .11;
    float a = 9., b = 9., c = 9., d = 9.;
    vec4 A = lobes[0], B = lobes[0], C = creases[0], D = creases[0];
    if (flatness < 1.) {
      for (int i = 0; i < lobeCount; i++) {
        vec2 to = lobes[i].xy - bent; float near = dot(to, to);
        if (near < a) { b = a; B = A; a = near; A = lobes[i]; } else if (near < b) { b = near; B = lobes[i]; }
      }
      for (int i = 0; i < ${CREASES}; i++) {
        vec2 to = creases[i].xy - bent; float near = dot(to, to);
        if (near < c) { d = c; D = C; c = near; C = creases[i]; } else if (near < d) { d = near; D = creases[i]; }
      }
    }
    float gap = (b - a) / (2. * max(distance(A.xy, B.xy), 1e-3));
    float fine = (d - c) / (2. * max(distance(C.xy, D.xy), 1e-3));
    vec2 slope = mix(B.xy * .66 + B.zw, A.xy * .66 + A.zw, .5 + .5 * clamp(gap / .009, 0., 1.)) + ball * .17;
    slope += mix(D.zw, C.zw, .5 + .5 * clamp(fine / .007, 0., 1.)) + rough * 1.9;
    float lit = dot(normalize(vec3(slope, 1.)), SUN) - .6;
    float crumpled = clamp(lit * 1.25, -1., 1.) - .16 * max(0., 1. - gap / .016);

    vec2 dent = wrinkle(page / 430., sheetGrain);
    float smoothed = clamp(-dot(dent, vec2(.55, .8)) * 3.3, -1., 1.);

    float tone = mix(crumpled * .5, smoothed * .34, flatness);
    float dark = mix(crumpled * 1.15, smoothed * .3, flatness);
    vec4 print = vec4(0.);
    vec2 on = page + vec2(sheet.x * .5, fold * .5) + dent * 15. + slope * 12. * (1. - flatness);
    if (printed > .5 && on.y < fold) print = texture(ink, on / vec2(sheet.x, fold)) * smoothstep(.15, .7, flatness);
    vec3 paper = fill * (1. - print.a) + print.rgb;
    vec3 shaded = mix(deep, vec3(0.), max(flatness, print.a));
    paper = tone > 0. ? mix(paper, vec3(1.), tone * (1. - print.a * .6)) : mix(paper, shaded, min(1., -dark));
    float cover = 1. - smoothstep(line - .5, line + .5, beyond);
    float inked = closed * smoothstep(-line - .5, -line + .5, beyond);
    color = vec4(mix(paper, vec3(.067), inked), 1.) * cover + shadow * (1. - cover);
  }`

let texture: HTMLImageElement | undefined
let loaded = false
export const paperLoaded = () => loaded

function stylesLoaded(): Promise<unknown> | undefined {
  const styles = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')
  if (!styles || styles.sheet) return
  return new Promise((done) => {
    for (const event of ['load', 'error']) styles.addEventListener(event, done, { once: true })
  })
}

async function loadPaper(): Promise<boolean> {
  if (typeof WebGL2RenderingContext === 'undefined') return false
  const image = new Image()
  image.src = folds
  await stylesLoaded()
  try {
    await Promise.all([image.decode(), document.fonts.load(`900 1em ${displayFont()}`)])
  } catch {
    return false
  }
  texture = image
  loaded = true
  return true
}

const displayFont = () => getComputedStyle(document.documentElement).getPropertyValue('--display')

export const paperReady = loadPaper()

export type FittedTitle = { lines: string[]; size: number }

function breakWord(pen: CanvasRenderingContext2D, word: string, width: number): string[] {
  const parts = ['']
  for (const letter of word) {
    if (pen.measureText(`${parts.at(-1)}${letter}-`).width > width) parts.push('')
    parts[parts.length - 1] += letter
  }
  return parts
}

export function fitTitle(title: string, { width, fold }: Sheet): FittedTitle | undefined {
  const pen = document.createElement('canvas').getContext('2d')
  if (!pen) return
  const font = displayFont()
  const room = width - 2 * edge()
  for (let size = TITLE.size; ; size -= 2) {
    pen.font = `900 ${size}px ${font}`
    const lines: string[] = []
    for (const word of title.trim().split(/\s+/)) {
      const longer = `${lines.at(-1) ?? ''}${word}`
      if (lines.length && pen.measureText(longer).width <= room) lines[lines.length - 1] = `${longer} `
      else if (pen.measureText(word).width <= room || size > TITLE.smallest) lines.push(`${word} `)
      else lines.push(...breakWord(pen, `${word} `, room))
    }
    const fits = lines.length * size * TITLE.leading <= fold * TITLE.room && lines.every((line) => pen.measureText(line.trimEnd()).width <= room)
    if (fits || size <= TITLE.smallest) return { lines, size }
  }
}

function inset(name: '--inset' | '--inset-left' | '--inset-right'): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0
}

const edge = () => Math.max(TITLE.left, inset('--inset-left'), inset('--inset-right'))

function drawInk(title: string, sheet: Sheet, color: PaperColor): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const density = Math.min(devicePixelRatio || 1, MAX_DENSITY)
  canvas.width = sheet.width * density
  canvas.height = sheet.fold * density
  const pen = canvas.getContext('2d')!
  const { lines, size } = fitTitle(title, sheet)!
  pen.scale(density, density)
  pen.fillStyle = PAPERS[color].ink
  pen.font = `900 ${size}px ${displayFont()}`
  const leading = size * TITLE.leading
  const left = edge()
  lines.forEach((line, i) => {
    const text = line.endsWith(' ') ? line : `${line}-`
    const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = pen.measureText(text)
    pen.fillText(text, left, inset('--inset') + TITLE.top + (i + 0.5) * leading + (ascent - descent) / 2)
  })
  return canvas
}

export const channels = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)

function createPainter(image: HTMLImageElement): Painter | null {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true })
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
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, WHOLE_SCREEN, gl.STATIC_DRAW)
  const spot = gl.getAttribLocation(program, 'spot')
  gl.enableVertexAttribArray(spot)
  gl.vertexAttribPointer(spot, 2, gl.FLOAT, false, 0, 0)

  const textureAt = (unit: number, filter: number, wrap: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    for (const each of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, each, filter)
    for (const each of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, each, wrap)
  }
  textureAt(UNITS.folds, gl.LINEAR, gl.REPEAT)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  textureAt(UNITS.outline, gl.NEAREST, gl.CLAMP_TO_EDGE)
  textureAt(UNITS.ink, gl.LINEAR, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  for (const [name, unit] of Object.entries(UNITS)) gl.uniform1i(at[name], unit)

  const sites = (of: Site[], length: number) => new Float32Array(Array.from({ length }, (_, i) => of[i] ?? [9, 9, 0, 0]).flat())
  let shownBall: Crumple | undefined
  return {
    canvas,
    clear: () => gl.clear(gl.COLOR_BUFFER_BIT),
    resize(width, height) {
      const density = Math.min(devicePixelRatio || 1, MAX_DENSITY, LONGEST_SIDE / Math.max(width, height))
      canvas.width = Math.round(width * density)
      canvas.height = Math.round(height * density)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.uniform2f(at.view, width, height)
      gl.uniform1f(at.density, density)
    },
    print(title, sheet, color) {
      gl.activeTexture(gl.TEXTURE0 + UNITS.ink)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawInk(title, sheet, color))
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    },
    paint(ball, sheet, { x, y, open, radius }, { width, height, fold }, color, printed) {
      if (ball !== shownBall) {
        gl.activeTexture(gl.TEXTURE0 + UNITS.outline)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, OUTLINE_STEPS, 1, 0, gl.RED, gl.FLOAT, ball.outline)
        gl.uniform4fv(at.lobes, sites(ball.lobes, LOBES))
        gl.uniform1i(at.lobeCount, ball.lobes.length)
        gl.uniform4fv(at.creases, sites(ball.creases, CREASES))
        gl.uniform4f(at.grain, ball.grain.x, ball.grain.y, ball.grain.angle, ball.grain.zoom * 0.19)
        shownBall = ball
      }
      gl.uniform4f(at.sheetGrain, sheet.grain.x, sheet.grain.y, sheet.grain.angle, sheet.grain.zoom * 0.5)
      gl.uniform2f(at.place, x, y)
      gl.uniform1f(at.open, open)
      gl.uniform1f(at.radius, radius)
      gl.uniform2f(at.sheet, width, height)
      gl.uniform1f(at.fold, fold)
      gl.uniform1f(at.printed, Number(printed))
      gl.uniform3fv(at.fill, channels(PAPERS[color].fill))
      gl.uniform3fv(at.deep, channels(PAPERS[color].deep))
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}

function sharedPainter(): () => Painter | null {
  let painter: Painter | null | undefined
  return () => {
    if (painter === undefined) {
      if (!texture) return null
      painter = createPainter(texture)
      painter?.canvas.addEventListener('webglcontextlost', () => {
        painter = undefined
      })
    }
    return painter
  }
}

const stillPainter = sharedPainter()

function copyTo(canvas: HTMLCanvasElement, from: HTMLCanvasElement) {
  canvas.width = from.width
  canvas.height = from.height
  canvas.getContext('2d')?.drawImage(from, 0, 0)
}

export const SPRITE_SHARE = 1.35
const DRAWING_MS = 6

export const spriteSize = (radius: number) => 2 * radius * SPRITE_SHARE

export function drawBall(seed: number, color: PaperColor, radius: number): HTMLCanvasElement | undefined {
  const painter = stillPainter()
  if (!painter) return
  const size = spriteSize(radius)
  const look = crumpleOf(seed)
  painter.resize(size, size)
  painter.paint(look, look, { x: size / 2, y: size / 2, open: 0, radius }, { width: size, height: size, fold: size }, color, false)
  const canvas = document.createElement('canvas')
  copyTo(canvas, painter.canvas)
  return canvas
}

const sprites = new Map<string, HTMLCanvasElement>()
const queue = new Set<() => void>()
let spriteRadius = 0

function drawQueued() {
  const until = performance.now() + DRAWING_MS
  for (const job of queue) {
    queue.delete(job)
    job()
    if (performance.now() > until) break
  }
  if (queue.size) requestAnimationFrame(drawQueued)
}

export function ballSprite(seed: number, color: PaperColor, radius: number, now: boolean, show: (sprite: HTMLCanvasElement) => void): () => void {
  if (radius !== spriteRadius) sprites.clear()
  spriteRadius = radius
  const key = `${seed} ${color}`
  const job = () => {
    const sprite = sprites.get(key) ?? drawBall(seed, color, radius)
    if (!sprite) return
    sprites.set(key, sprite)
    show(sprite)
  }
  if (now || sprites.has(key)) job()
  else {
    queue.add(job)
    if (queue.size === 1) requestAnimationFrame(drawQueued)
  }
  return () => queue.delete(job)
}

export function drawPaper(canvas: HTMLCanvasElement, seed: number, color: PaperColor, title: string, size: Sheet): boolean {
  const painter = stillPainter()
  if (!painter) return false
  painter.resize(size.width, size.height)
  if (title) painter.print(title, size, color)
  painter.paint(crumpleOf(seed), crumpleOf(seed), { x: size.width / 2, y: size.fold / 2, open: 1, radius: 1 }, size, color, Boolean(title))
  copyTo(canvas, painter.canvas)
  return true
}

export function drawSheet(canvas: HTMLCanvasElement, seed: number, color: PaperColor, title: string, size: Sheet): boolean {
  if (!drawPaper(canvas, seed, color, title, size)) return false
  const pen = canvas.getContext('2d')!
  const folds = foldsOf(seed)
  pen.scale(canvas.width / size.width, canvas.height / size.height)
  for (let sheet = 0; sheet * size.fold < size.height; sheet++) {
    const upright = sheet % 2 ? -1 : 1
    const spots = folds.spots.map(([x, y]): Spot => [((x + 1) / 2) * size.width, (sheet + (y * upright + 1) / 2) * size.fold])
    shadeFolds(pen, folds, spots, PAPERS[color].deep, SMOOTHED)
  }
  return true
}
