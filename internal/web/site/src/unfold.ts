import { mix, seeded } from './crumple.ts'
import { ease, PAPERS, SPRITE_SHARE, type PaperColor } from './paper.ts'

type Crease = { u: number; v: number; ballX: number; ballY: number; height: number; late: number }
export type Folds = { creases: Crease[]; faces: number[][]; edges: number[][] }
export type Pose = { x: number; y: number; open: number; radius: number }

export type Unfolder = {
  canvas: HTMLCanvasElement
  resize: () => void
  hold: (ball: HTMLCanvasElement) => void
  print: (sheet: HTMLCanvasElement) => void
  paint: (pose: Pose, color: PaperColor, folds?: Folds) => void
  clear: () => void
}

const TURN = Math.PI * 2
const COLUMNS = 7
const ROWS = 12
const MAX_DENSITY = 2
const SUN = [-0.46, -0.66, 0.6]
const FACING = 0.6
const SHEET_FROM = 0.03
const BALL_GONE = { from: 0.05, over: 0.13 }
const DEPTH = { crumpled: 26, opened: 30 }
const LAST_CREASE = 1.4
const OUTLINE = 0.025
const SHADOW = { x: 10, y: 18, blur: 26, alpha: 0.4 }
const FACE_FLOATS = 6
const EDGE_FLOATS = 6

export function foldsOf(seed: number): Folds {
  const random = seeded(seed)
  const spread = (strength: number) => (random() - 0.5) * strength
  const [first, second] = [random() * TURN, random() * TURN]
  const creases: Crease[] = []
  for (let row = 0; row <= ROWS; row++) {
    for (let column = 0; column <= COLUMNS; column++) {
      const u = (column + (column % COLUMNS ? spread(0.85) : 0)) / COLUMNS
      const v = (row + (row % ROWS ? spread(0.85) : 0)) / ROWS
      const [x, y] = [u * 2 - 1, v * 2 - 1]
      const reach = Math.max(Math.abs(x), Math.abs(y)) * mix(0.78, 0.98, random())
      const angle = Math.atan2(y, x)
      const gust = 0.5 + 0.25 * Math.sin(angle * 2 + first) + 0.25 * Math.sin(angle * 3 + second)
      const twisted = angle + spread(0.5)
      creases.push({ u, v, ballX: Math.cos(twisted) * reach, ballY: Math.sin(twisted) * reach, height: spread(2), late: gust * 0.3 + random() * 0.1 })
    }
  }
  const faces: number[][] = []
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const a = row * (COLUMNS + 1) + column
      const [b, c, d] = [a + 1, a + COLUMNS + 1, a + COLUMNS + 2]
      faces.push(...(random() < 0.5 ? [[a, b, c], [b, d, c]] : [[a, b, d], [a, d, c]]))
    }
  }
  const edges = new Map(faces.flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]]).map((edge) => [edge.toSorted((one, other) => one - other).join(), edge]))
  return { creases, faces, edges: [...edges.values()] }
}

const clampShare = (x: number) => Math.min(1, Math.max(0, x))

export function shapeAt({ creases }: Folds, { x, y, open, radius }: Pose, width: number, height: number) {
  return creases.map((crease) => {
    const flat = ease(clampShare(open * LAST_CREASE - crease.late))
    return {
      x: mix(x + crease.ballX * radius, crease.u * width, flat),
      y: mix(y + crease.ballY * radius, crease.v * height, flat),
      z: crease.height * mix(DEPTH.crumpled, DEPTH.opened, flat) * Math.sqrt(1 - flat * flat),
      flat,
    }
  })
}

const FACE_VERTEX = `#version 300 es
  layout(location = 0) in vec2 spot; layout(location = 1) in vec2 at; layout(location = 2) in vec2 look;
  uniform vec2 view; out vec2 on; flat out vec2 tone;
  void main() { on = at; tone = look; gl_Position = vec4(spot / view * vec2(2., -2.) + vec2(-1., 1.), 0., 1.); }`

const FACE_FRAGMENT = `#version 300 es
  precision highp float;
  in vec2 on; flat in vec2 tone; uniform sampler2D paper; uniform vec3 deep; out vec4 color;
  void main() {
    vec4 seen = texture(paper, on) * tone.y;
    float light = max(tone.x, 0.) * .42, dark = min(.85, max(-tone.x, 0.) * .95);
    color = vec4(mix(mix(seen.rgb, vec3(seen.a), light), deep * seen.a, dark), seen.a);
  }`

const EDGE_VERTEX = `#version 300 es
  layout(location = 0) in vec4 ends; layout(location = 1) in vec2 corner;
  uniform vec2 view, shift; uniform float reach; out vec2 p; flat out vec4 line;
  void main() {
    vec2 a = ends.xy, b = ends.zw, way = b - a;
    way = length(way) > .01 ? normalize(way) : vec2(1., 0.);
    vec2 side = vec2(-way.y, way.x);
    p = mix(a, b, corner.x * .5 + .5) + (way * corner.x + side * corner.y) * (reach + 1.);
    line = ends;
    gl_Position = vec4((p + shift) / view * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
  }`

const EDGE_FRAGMENT = `#version 300 es
  precision highp float;
  in vec2 p; flat in vec4 line; uniform float reach, soft; uniform vec4 ink; out vec4 color;
  void main() {
    vec2 way = line.zw - line.xy, to = p - line.xy;
    float far = length(to - way * clamp(dot(to, way) / max(dot(way, way), 1e-3), 0., 1.));
    color = ink * (1. - smoothstep(reach - soft, reach, far));
  }`

function link(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram | null {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null
}

const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]

function createUnfolder(): Unfolder | null {
  if (typeof WebGL2RenderingContext === 'undefined') return null
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!gl) return null
  const face = link(gl, FACE_VERTEX, FACE_FRAGMENT)
  const edge = link(gl, EDGE_VERTEX, EDGE_FRAGMENT)
  if (!face || !edge) return null
  const at = (program: WebGLProgram, name: string) => gl.getUniformLocation(program, name)
  const faceAt = { view: at(face, 'view'), deep: at(face, 'deep') }
  const edgeAt = { view: at(edge, 'view'), shift: at(edge, 'shift'), reach: at(edge, 'reach'), soft: at(edge, 'soft'), ink: at(edge, 'ink') }

  const layout = (sizes: number[]) => {
    const array = gl.createVertexArray()
    const buffer = gl.createBuffer()
    gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    const stride = sizes.reduce((sum, size) => sum + size) * Float32Array.BYTES_PER_ELEMENT
    let offset = 0
    sizes.forEach((size, i) => {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset)
      offset += size * Float32Array.BYTES_PER_ELEMENT
    })
    return (data: number[]) => {
      gl.bindVertexArray(array)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW)
    }
  }
  const faceData = layout([2, 2, 2])
  const edgeData = layout([4, 2])
  const textures = { ball: gl.createTexture(), sheet: gl.createTexture() }
  const fill = (texture: WebGLTexture, image: HTMLCanvasElement) => {
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE)
  }
  gl.enable(gl.BLEND)

  const drawFaces = (texture: WebGLTexture, data: number[], color: PaperColor) => {
    gl.useProgram(face)
    gl.uniform2f(faceAt.view, innerWidth, innerHeight)
    gl.uniform3fv(faceAt.deep, [1, 3, 5].map((i) => parseInt(PAPERS[color].deep.slice(i, i + 2), 16) / 255))
    gl.bindTexture(gl.TEXTURE_2D, texture)
    faceData(data)
    gl.drawArrays(gl.TRIANGLES, 0, data.length / FACE_FLOATS)
  }

  function drawSheet(pose: Pose, color: PaperColor, folds: Folds) {
    const points = shapeAt(folds, pose, innerWidth, innerHeight)
    const faces = folds.faces.map((corners) => {
      const [a, b, c] = corners.map((i) => points[i])
      const [ux, uy, uz, vx, vy, vz] = [b.x - a.x, b.y - a.y, b.z - a.z, c.x - a.x, c.y - a.y, c.z - a.z]
      const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const length = (Math.hypot(...normal) || 1) * (normal[2] < 0 ? -1 : 1)
      const flat = (a.flat + b.flat + c.flat) / 3
      const lit = normal.reduce((sum, part, i) => sum + (part / length) * SUN[i], 0) - FACING
      return { corners, depth: a.z + b.z + c.z, tone: lit * (1 - flat ** 5) }
    })
    const edges = folds.edges.flatMap(([a, b]) => CORNERS.flatMap((corner) => [points[a].x, points[a].y, points[b].x, points[b].y, ...corner]))
    const vertices = faces
      .toSorted((a, b) => a.depth - b.depth)
      .flatMap(({ corners, tone }) => corners.flatMap((i) => [points[i].x, points[i].y, folds.creases[i].u, folds.creases[i].v, tone, 1]))
    const leaving = clampShare((1 - pose.open) * 6)

    gl!.useProgram(edge)
    gl!.uniform2f(edgeAt.view, innerWidth, innerHeight)
    edgeData(edges)
    const drawEdges = (reach: number, soft: number, shift: number[], ink: number[]) => {
      gl!.uniform1f(edgeAt.reach, reach)
      gl!.uniform1f(edgeAt.soft, soft)
      gl!.uniform2fv(edgeAt.shift, shift)
      gl!.uniform4fv(edgeAt.ink, ink)
      gl!.drawArrays(gl!.TRIANGLES, 0, edges.length / EDGE_FLOATS)
    }
    const shade = SHADOW.alpha * leaving
    gl!.blendEquation(gl!.MAX)
    drawEdges(SHADOW.blur, SHADOW.blur, [SHADOW.x, SHADOW.y], [0.043 * shade, 0.1 * shade, 0.2 * shade, shade])
    gl!.blendEquation(gl!.FUNC_ADD)
    const line = OUTLINE * 2 * pose.radius * leaving
    if (line > 0.1) drawEdges(line + 0.5, 1, [0, 0], [0.067, 0.067, 0.067, 1])
    drawFaces(textures.sheet, vertices, color)
  }

  return {
    canvas,
    resize() {
      const density = Math.min(devicePixelRatio || 1, MAX_DENSITY)
      canvas.width = Math.round(innerWidth * density)
      canvas.height = Math.round(innerHeight * density)
      gl.viewport(0, 0, canvas.width, canvas.height)
    },
    hold: (ball) => fill(textures.ball, ball),
    print: (sheet) => fill(textures.sheet, sheet),
    clear: () => gl.clear(gl.COLOR_BUFFER_BIT),
    paint(pose, color, folds) {
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      const { x, y, open, radius } = pose
      const unfolding = folds && open > SHEET_FROM
      if (unfolding) drawSheet(pose, color, folds)
      const seen = unfolding ? 1 - clampShare((open - BALL_GONE.from) / BALL_GONE.over) : 1
      const half = radius * SPRITE_SHARE
      if (seen > 0) drawFaces(textures.ball, CORNERS.flatMap(([i, j]) => [x + i * half, y + j * half, i * 0.5 + 0.5, j * 0.5 + 0.5, 0, seen]), color)
    },
  }
}

let shared: Unfolder | null | undefined

export function unfolder(): Unfolder | null {
  if (shared === undefined) {
    shared = createUnfolder()
    shared?.canvas.addEventListener('webglcontextlost', () => {
      shared = undefined
    })
  }
  return shared
}
