import { crumpleOf, mix, seeded } from './crumple.ts'
import { channels, ease, PAPERS, SPRITE_SHARE, type PaperColor } from './paper.ts'

type Crease = { u: number; v: number; ballX: number; ballY: number; depth: number; height: number; late: number }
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
const FRONT = 0.55
const RING = 40
const BORDER = { across: 5, down: 9 }
const CREASED = { front: 24, back: 44 }
const TRIES = 8
const TUCKED = { reach: 0.5, inset: 0.84 }
const FAR = 20
const MAX_DENSITY = 2
const SUN = [-0.46, -0.66, 0.6]
const FACING = 0.6
const UNCURLED = 0.4
const INSIDE_LINE = 0.97
const DEPTH = { crumpled: 26, opened: 30 }
const LAST_CREASE = 1.5
const OUTLINE = 0.025
const SHADOW = { x: 10, y: 18, blur: 26, alpha: 0.4 }
const BALL_SHADOW = { x: 0.06, y: 0.11, blur: 0.14 }
const LIFTED = 0.15
const FACE_FLOATS = 9
const EDGE_FLOATS = 6

type Spot = [x: number, y: number]

function triangulate(spots: Spot[]): number[][] {
  const all: Spot[] = [...spots, [-FAR, -FAR], [FAR, -FAR], [0, FAR]]
  const around = (corners: number[]) => {
    const [[ax, ay], [bx, by], [cx, cy]] = corners.map((i) => all[i])
    const twice = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    const [a, b, c] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy]
    const x = (a * (by - cy) + b * (cy - ay) + c * (ay - by)) / twice
    const y = (a * (cx - bx) + b * (ax - cx) + c * (bx - ax)) / twice
    return { corners, x, y, reach: (ax - x) ** 2 + (ay - y) ** 2, flipped: twice < 0 }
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
    faces = [...faces.filter((face) => !hit.includes(face)), ...[...rim.values()].map(([a, b]) => around([a, b, i]))]
  })
  return faces.filter(({ corners }) => corners.every((i) => i < spots.length)).map(({ corners: [a, b, c], flipped }) => (flipped ? [a, c, b] : [a, b, c]))
}

const span = ([x, y]: Spot) => Math.max(Math.abs(x), Math.abs(y))

export function foldsOf(seed: number, ball = seed): Folds {
  const random = seeded(seed)
  const spread = (strength: number) => (random() - 0.5) * strength
  const { outline } = crumpleOf(ball)
  const [first, second] = [random() * TURN, random() * TURN]
  const along = (count: number) => Array.from({ length: count }, (_, i) => ((i + 1 + spread(0.5)) / (count + 1)) * 2 - 1)
  const spots: Spot[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  for (const side of [-1, 1]) {
    spots.push(...along(BORDER.across).map((x): Spot => [x, side]), ...along(BORDER.down).map((y): Spot => [side, y]))
  }
  for (let i = 0; i < RING; i++) {
    const angle = ((i + 0.5) / RING) * TURN
    const way: Spot = [Math.cos(angle), Math.sin(angle)]
    spots.push([(way[0] / span(way)) * FRONT, (way[1] / span(way)) * FRONT])
  }
  const scatter = (count: number, from: number, to: number) => {
    for (let i = 0; i < count; i++) {
      const tries = Array.from({ length: TRIES }, (): Spot => {
        const way: Spot = [spread(2), spread(2)]
        const goal = Math.sqrt(mix(from * from, to * to, random()))
        return [(way[0] / span(way)) * goal, (way[1] / span(way)) * goal]
      })
      const room = ([x, y]: Spot) => Math.min(...spots.map((spot) => Math.hypot(spot[0] - x, spot[1] - y)))
      spots.push(tries.reduce((best, spot) => (room(spot) > room(best) ? spot : best)))
    }
  }
  scatter(CREASED.front, 0, FRONT * 0.88)
  scatter(CREASED.back, FRONT * 1.12, 0.92)

  const creases = spots.map((spot) => {
    const angle = Math.atan2(spot[1], spot[0])
    const tucked = Math.max(0, (span(spot) - FRONT) / (1 - FRONT))
    const hidden = tucked > 1e-6
    const share = hidden ? mix(1, TUCKED.reach, tucked) * TUCKED.inset : Math.min(1, span(spot) / FRONT)
    const reach = share * (outline[Math.floor((((angle + TURN) % TURN) / TURN) * outline.length) % outline.length] - OUTLINE)
    const gust = 0.5 + 0.25 * Math.sin(angle * 2 + first) + 0.25 * Math.sin(angle * 3 + second)
    return {
      u: (spot[0] + 1) / 2,
      v: (spot[1] + 1) / 2,
      ballX: Math.cos(angle) * reach,
      ballY: Math.sin(angle) * reach,
      depth: hidden ? -DEPTH.crumpled * (1 + tucked) : DEPTH.crumpled * Math.sqrt(1 - share * share),
      height: spread(2),
      late: gust * 0.32 + random() * 0.12,
    }
  })
  const faces = triangulate(spots)
  const edges = new Map(faces.flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]]).map((edge) => [edge.toSorted((one, other) => one - other).join(), edge]))
  return { creases, faces, edges: [...edges.values()] }
}

const inSprite = (at: number) => 0.5 + (at * INSIDE_LINE) / (2 * SPRITE_SHARE)
const clampShare = (x: number) => Math.min(1, Math.max(0, x))

export function shapeAt({ creases }: Folds, { x, y, open, radius }: Pose, width: number, height: number) {
  return creases.map((crease) => {
    const flat = ease(clampShare(open * LAST_CREASE - crease.late))
    return {
      x: mix(x + crease.ballX * radius, crease.u * width, flat),
      y: mix(y + crease.ballY * radius, crease.v * height, flat),
      z: crease.depth * (1 - flat) + crease.height * DEPTH.opened * 4 * flat * (1 - flat),
      flat,
    }
  })
}

const FACE_VERTEX = `#version 300 es
  layout(location = 0) in vec2 spot; layout(location = 1) in vec2 at; layout(location = 2) in vec2 inBall; layout(location = 3) in vec3 look;
  uniform vec2 view; out vec2 onSheet, onBall; flat out vec3 state;
  void main() { onSheet = at; onBall = inBall; state = look; gl_Position = vec4(spot / view * vec2(2., -2.) + vec2(-1., 1.), 0., 1.); }`

const FACE_FRAGMENT = `#version 300 es
  precision highp float;
  in vec2 onSheet, onBall; flat in vec3 state; uniform sampler2D sheet, ball; uniform vec3 fill, deep; out vec4 color;
  void main() {
    vec4 crumpled = texture(ball, onBall);
    vec3 page = state.z > .5 ? fill : texture(sheet, onSheet).rgb;
    float light = max(state.x, 0.) * .42, dark = min(.85, max(-state.x, 0.) * .95);
    page = mix(mix(page, vec3(1.), light), deep, dark);
    color = mix(crumpled, vec4(page, 1.), state.y);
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
  const faceAt = { view: at(face, 'view'), deep: at(face, 'deep'), fill: at(face, 'fill') }
  gl.useProgram(face)
  gl.uniform1i(at(face, 'sheet'), 0)
  gl.uniform1i(at(face, 'ball'), 1)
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
  const faceData = layout([2, 2, 2, 3])
  const edgeData = layout([4, 2])
  const textures = [gl.createTexture(), gl.createTexture()]
  const fill = (unit: number, image: HTMLCanvasElement) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, textures[unit])
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE)
  }
  gl.enable(gl.BLEND)

  const drawFaces = (data: number[], color: PaperColor) => {
    gl.useProgram(face)
    gl.uniform2f(faceAt.view, innerWidth, innerHeight)
    gl.uniform3fv(faceAt.deep, channels(PAPERS[color].deep))
    gl.uniform3fv(faceAt.fill, channels(PAPERS[color].fill))
    faceData(data)
    gl.drawArrays(gl.TRIANGLES, 0, data.length / FACE_FLOATS)
  }

  function drawSheet(pose: Pose, color: PaperColor, folds: Folds) {
    const points = shapeAt(folds, pose, innerWidth, innerHeight)
    const faces = folds.faces.map((corners) => {
      const [a, b, c] = corners.map((i) => points[i])
      const [ux, uy, uz, vx, vy, vz] = [b.x - a.x, b.y - a.y, b.z - a.z, c.x - a.x, c.y - a.y, c.z - a.z]
      const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const back = normal[2] < 0
      const length = (Math.hypot(...normal) || 1) * (back ? -1 : 1)
      const flat = (a.flat + b.flat + c.flat) / 3
      const lit = normal.reduce((sum, part, i) => sum + (part / length) * SUN[i], 0) - FACING
      return { corners, depth: a.z + b.z + c.z, look: [lit * (1 - flat ** 5), back ? 1 : ease(clampShare(flat / UNCURLED)), Number(back)] }
    })
    const edges = folds.edges.flatMap(([a, b]) => CORNERS.flatMap((corner) => [points[a].x, points[a].y, points[b].x, points[b].y, ...corner]))
    const vertices = faces
      .toSorted((a, b) => a.depth - b.depth)
      .flatMap(({ corners, look }) =>
        corners.flatMap((i) => {
          const { u, v, ballX, ballY } = folds.creases[i]
          return [points[i].x, points[i].y, u, v, inSprite(ballX), inSprite(ballY), ...look]
        }),
      )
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
    const lifted = clampShare(pose.open / LIFTED)
    const drop = (of: 'x' | 'y' | 'blur') => mix(BALL_SHADOW[of] * pose.radius, SHADOW[of], lifted)
    gl!.blendEquation(gl!.MAX)
    drawEdges(drop('blur'), drop('blur'), [drop('x'), drop('y')], [0.043 * shade, 0.1 * shade, 0.2 * shade, shade])
    gl!.blendEquation(gl!.FUNC_ADD)
    const line = OUTLINE * 2 * pose.radius * leaving
    if (line > 0.1) drawEdges(line + 0.5, 1, [0, 0], [0.067, 0.067, 0.067, 1])
    drawFaces(vertices, color)
  }

  return {
    canvas,
    resize() {
      const density = Math.min(devicePixelRatio || 1, MAX_DENSITY)
      canvas.width = Math.round(innerWidth * density)
      canvas.height = Math.round(innerHeight * density)
      gl.viewport(0, 0, canvas.width, canvas.height)
    },
    hold: (ball) => fill(1, ball),
    print: (sheet) => fill(0, sheet),
    clear: () => gl.clear(gl.COLOR_BUFFER_BIT),
    paint(pose, color, folds) {
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      const { x, y, open, radius } = pose
      if (folds && open > 0) return drawSheet(pose, color, folds)
      const half = radius * SPRITE_SHARE
      drawFaces(CORNERS.flatMap(([i, j]) => [x + i * half, y + j * half, 0, 0, i * 0.5 + 0.5, j * 0.5 + 0.5, 0, 0, 0]), color)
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
