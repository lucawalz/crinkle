import { crinkle } from './crinkle.ts'
import { BALL_RADIUS, clamp, createPainter, ease, FOLDS, mix, openFor, PAPER, shapeOf, type Painter, type Shape } from './paper.ts'
import { BALLS, BOWL_VIEW, type Spot } from './pile.ts'

const BOWL = { middle: 135, neck: 71, radius: 118, centerY: 140, floor: 239, glass: 2 }
const BALL_REACH = 29
const BALL_SPACING = BALL_RADIUS * 1.86
const GRAB_REACH = BALL_RADIUS * 1.5
const OUT_AT = -14
const LIFT_TO = OUT_AT - 40
const DROP_FROM = OUT_AT - 30
const MAX_RISE = 2.5
const MAX_TRAVEL = 16
const COLLISION_ROUNDS = 10
const FRAME_MS = 1000 / 60
const SHORTEST_FRAME_MS = 1
const LONGEST_FRAME_MS = 50
const GRAVITY = 2600
const STILL = 0.12
const SETTLE_SECONDS = 0.35
const RETURN_SECONDS = 0.55
const AUTO_LIFT_SPEED = 620
const AUTO_OPEN_SECONDS = 1.9
const COMPLETE_AT = 0.93
const FLAT_AT = 0.995
const OPEN_WITHOUT_NOTE = 0.04
const SHEET = { share: 0.88, margin: 36, widest: 330, aboveMiddle: 52 }
const SHEET_TURN = (-2 * Math.PI) / 180

type Ball = { sprite: HTMLElement; shape: Shape; x: number; y: number; oldX: number; oldY: number; turn: number }
type Finger = { x: number; y: number; startX: number; startY: number; offsetX: number; offsetY: number }
type Mode = 'jar' | 'settle' | 'ball' | 'return' | 'open'

export type Printed = { title: string; author: string }

export type PullHooks = {
  draw: () => Promise<Printed | undefined>
  onOut: (out: boolean) => void
  onOpened: () => void
  onPaperLost: () => void
}

export type Pull = { openAny: () => void; stop: () => void }

let sharedPainter: Painter | null | undefined

function getPainter(): Painter | null {
  if (sharedPainter === undefined) {
    sharedPainter = createPainter()
    sharedPainter?.canvas.addEventListener('webglcontextlost', () => {
      sharedPainter = undefined
    })
  }
  return sharedPainter
}

export function startPull(pile: HTMLElement, spots: Spot[], { draw, onOut, onOpened, onPaperLost }: PullHooks): Pull {
  const painter = getPainter()
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const balls: Ball[] = spots.map(({ x, y, turn }, i) => ({
    sprite: pile.children[i] as HTMLElement,
    shape: shapeOf(i % BALLS.length),
    x,
    y,
    oldX: x,
    oldY: y,
    turn: (turn * Math.PI) / 180,
  }))
  const fingers = new Map<number, Finger>()
  let mode: Mode = 'jar'
  let active: Ball | null = null
  let out = false
  let auto = false
  let printed = false
  let stopped = false
  let open = 0
  let fallSpeed = 0
  let progress = 0
  let from = { x: 0, y: 0, turn: 0 }
  let frame = 0
  let last = 0
  let lastSpot: { x: number; y: number; open: number } | null = null
  let lastCrease = 0
  let place = { left: 0, top: 0, scale: 1, width: innerWidth, height: innerHeight }

  const toBowl = (x: number, y: number) => ({ x: (x - place.left) / place.scale + BOWL_VIEW.x, y: (y - place.top) / place.scale + BOWL_VIEW.y })
  const toScreen = (x: number, y: number) => ({ x: (x - BOWL_VIEW.x) * place.scale + place.left, y: (y - BOWL_VIEW.y) * place.scale + place.top })
  const sheetScale = () => Math.min((place.width - SHEET.margin) * SHEET.share, SHEET.widest) / PAPER.width
  const center = () => toBowl(place.width / 2, place.height / 2 - SHEET.aboveMiddle)

  const gliding = () => mode === 'settle' || mode === 'return'

  function measure() {
    const { left, top, width } = pile.getBoundingClientRect()
    place = { left, top, scale: width / BOWL_VIEW.width || 1, width: innerWidth, height: innerHeight }
  }

  function keepInside(ball: Ball) {
    const reach = BOWL.radius - BOWL.glass - BALL_REACH
    const neck = BOWL.neck - BOWL.glass - BALL_REACH
    const x = ball.x - BOWL.middle
    const y = ball.y - BOWL.centerY
    const far = Math.hypot(x, y)
    if (y <= 0) {
      const room = Math.max(neck, Math.sqrt(Math.max(0, reach * reach - y * y)))
      ball.x = clamp(ball.x, BOWL.middle - room, BOWL.middle + room)
    } else if (far > reach) {
      ball.x = BOWL.middle + (x * reach) / far
      ball.y = BOWL.centerY + (y * reach) / far
    }
    ball.y = Math.min(ball.y, BOWL.floor - BALL_REACH)
  }

  function pushApart(a: Ball, b: Ball) {
    const x = b.x - a.x
    const y = b.y - a.y
    const gap = Math.hypot(x, y) || 0.01
    const overlap = BALL_SPACING - gap
    if (overlap <= 0) return
    const share = a === active ? 0 : b === active ? 1 : 0.5
    a.x -= (x / gap) * overlap * share
    a.y -= (y / gap) * overlap * share
    b.x += (x / gap) * overlap * (1 - share)
    b.y += (y / gap) * overlap * (1 - share)
  }

  function tumble(seconds: number): boolean {
    const loose = balls.filter((ball) => ball !== active)
    for (const ball of loose) {
      const moveX = (ball.x - ball.oldX) * 0.97
      const moveY = (ball.y - ball.oldY) * 0.97
      ball.oldX = ball.x
      ball.oldY = ball.y
      ball.x += moveX
      ball.y += moveY + GRAVITY * seconds * seconds
    }
    const solid = mode === 'jar' ? balls : loose
    for (let round = 0; round < COLLISION_ROUNDS; round++) {
      solid.forEach((a, i) => solid.slice(i + 1).forEach((b) => pushApart(a, b)))
      loose.forEach(keepInside)
    }
    let moving = false
    for (const ball of loose) {
      const x = ball.x - ball.oldX
      const y = ball.y - ball.oldY
      const travelled = Math.hypot(x, y)
      if (travelled > MAX_TRAVEL) {
        ball.oldX = ball.x - (x / travelled) * MAX_TRAVEL
        ball.oldY = ball.y - (y / travelled) * MAX_TRAVEL
      }
      if (y < -MAX_RISE) ball.oldY = ball.y + MAX_RISE
      if (travelled < STILL) {
        ball.x = ball.oldX
        ball.y = ball.oldY
      } else {
        ball.turn += (x / BALL_RADIUS) * 0.7
        moving = true
      }
    }
    return moving
  }

  function grab(ball: Ball) {
    active = ball
    out = false
    printed = false
    open = 0
    crinkle.crease()
  }

  function dropBack() {
    if (active) {
      active.oldX = active.x
      active.oldY = active.y
    }
    active = null
    auto = false
    out = false
    mode = 'jar'
    onOut(false)
  }

  function startMove(next: 'settle' | 'return') {
    if (!active) return
    from = { x: active.x, y: active.y, turn: active.turn % (2 * Math.PI) }
    progress = 0
    fingers.clear()
    mode = next
  }

  function leaveJar() {
    out = true
    onOut(true)
    void draw().then((note) => {
      if (stopped) return
      if (note && painter) {
        painter.print(note.title, note.author)
        printed = true
      } else {
        auto = false
        startMove('return')
      }
      wake()
    })
  }

  function finish() {
    open = 1
    auto = false
    fingers.clear()
    mode = 'open'
    crinkle.crease()
    onOpened()
  }

  function moveInJar(ball: Ball, seconds: number) {
    const [finger] = fingers.values()
    if (finger) {
      const spot = toBowl(finger.x, finger.y)
      const before = ball.x
      ball.x = spot.x + finger.offsetX
      ball.y = spot.y + finger.offsetY
      if (!out && ball.y < OUT_AT) leaveJar()
      if (!out) keepInside(ball)
      ball.turn += ((ball.x - before) / BALL_RADIUS) * 0.5
    } else if (auto) {
      ball.y -= AUTO_LIFT_SPEED * seconds
      ball.x = mix(ball.x, BOWL.middle, 1 - Math.exp(-9 * seconds))
      keepInside(ball)
      if (!out && ball.y < OUT_AT) leaveJar()
      if (ball.y < LIFT_TO) startMove('settle')
    }
  }

  function unfold(ball: Ball, seconds: number) {
    if (fingers.size) {
      const drag = [...fingers.values()].reduce((sum, finger) => sum + Math.hypot(finger.x - finger.startX, finger.y - finger.startY), 0)
      open += (openFor(ball.shape, drag, place.scale, sheetScale()) - open) * (1 - Math.exp(-22 * seconds))
    } else if (auto) {
      open += seconds / AUTO_OPEN_SECONDS
    } else {
      fallSpeed += 6 * seconds
      open -= fallSpeed * seconds
    }
    open = clamp(open, 0, printed ? 1 : OPEN_WITHOUT_NOTE)
    ball.turn = SHEET_TURN * open
    if (open >= FLAT_AT) finish()
  }

  function step(seconds: number): boolean {
    if (active) {
      if (mode === 'jar') moveInJar(active, seconds)
      else if (mode === 'ball') unfold(active, seconds)
      else if (gliding()) {
        progress += seconds / (mode === 'settle' ? SETTLE_SECONDS : RETURN_SECONDS)
        const t = calm.matches ? 1 : ease(clamp(progress, 0, 1))
        const goal = mode === 'settle' ? center() : { x: BOWL.middle, y: DROP_FROM }
        active.x = mix(from.x, goal.x, t)
        active.y = mix(from.y, goal.y, t)
        active.turn = mix(from.turn, 0, t)
        open = mode === 'return' ? open * (1 - t) : open
        if (t >= 1 && mode === 'return') dropBack()
        else if (t >= 1) {
          fallSpeed = 0
          mode = 'ball'
        }
      }
    }
    const tumbling = tumble(FRAME_MS / 1000)
    return Boolean(fingers.size || auto || gliding() || (mode === 'ball' && open > 0) || tumbling)
  }

  function show() {
    for (const ball of balls) {
      const { x, y } = toScreen(ball.x, ball.y)
      ball.sprite.style.visibility = ball === active ? 'hidden' : 'visible'
      ball.sprite.style.transform = `translate(-50%, -50%) translate3d(${x - place.left}px, ${y - place.top}px, 0) rotate(${ball.turn}rad)`
    }
    if (!painter) return
    painter.canvas.classList.toggle('out', out)
    if (!active) {
      painter.clear()
      return
    }
    const spot = toScreen(active.x, active.y)
    painter.paint({ shape: active.shape, ...spot, turn: active.turn, open, scale: mix(place.scale, sheetScale(), open) })
  }

  function listen(seconds: number) {
    const spot = active && { x: active.x, y: active.y, open }
    if (spot && lastSpot) {
      crinkle.move(Math.hypot(spot.x - lastSpot.x, spot.y - lastSpot.y) * 0.5 + Math.abs(spot.open - lastSpot.open) * 420, seconds)
    } else crinkle.quiet()
    lastSpot = spot
    const crease = Math.floor(open * FOLDS)
    if (crease !== lastCrease && active) crinkle.crease()
    lastCrease = crease
  }

  function tick(now: number) {
    frame = 0
    const seconds = clamp(last ? now - last : FRAME_MS, SHORTEST_FRAME_MS, LONGEST_FRAME_MS) / 1000
    last = now
    if (mode === 'return') measure()
    const moving = step(seconds)
    if (stopped) return
    show()
    listen(seconds)
    if (moving) frame = requestAnimationFrame(tick)
    else crinkle.quiet()
  }

  function wake() {
    if (frame || stopped) return
    last = 0
    lastSpot = null
    frame = requestAnimationFrame(tick)
  }

  function press(event: PointerEvent) {
    crinkle.unlock()
    if (!painter || auto) return
    const finger = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, offsetX: 0, offsetY: 0 }
    if (mode === 'jar' && !fingers.size) {
      measure()
      const spot = toBowl(finger.x, finger.y)
      const distance = (ball: Ball) => Math.hypot(ball.x - spot.x, ball.y - spot.y)
      const nearest = balls.reduce((best, ball) => (distance(ball) < distance(best) ? ball : best))
      if (distance(nearest) > GRAB_REACH) return
      grab(nearest)
      finger.offsetX = nearest.x - spot.x
      finger.offsetY = nearest.y - spot.y
      pile.setPointerCapture(event.pointerId)
    } else if (mode === 'ball') {
      fallSpeed = 0
      painter.canvas.setPointerCapture(event.pointerId)
    } else return
    fingers.set(event.pointerId, finger)
    wake()
  }

  function drag(event: PointerEvent) {
    const finger = fingers.get(event.pointerId)
    if (!finger) return
    finger.x = event.clientX
    finger.y = event.clientY
  }

  function release(event: PointerEvent) {
    if (!fingers.delete(event.pointerId) || fingers.size) return
    if (mode === 'jar' && active) {
      if (out) startMove('settle')
      else dropBack()
    } else if (mode === 'ball') {
      fallSpeed = 0
      if (open >= COMPLETE_AT) finish()
    }
    wake()
  }

  function arrange() {
    measure()
    painter?.resize(place.width, place.height)
    if (active && mode === 'ball') Object.assign(active, center())
    show()
  }

  const hush = () => {
    if (document.hidden) crinkle.quiet()
  }
  const listeners = new AbortController()
  const { signal } = listeners
  for (const surface of painter ? [pile, painter.canvas] : [pile]) {
    surface.addEventListener('pointerdown', press, { signal })
    surface.addEventListener('pointermove', drag, { signal })
    surface.addEventListener('pointerup', release, { signal })
    surface.addEventListener('pointercancel', release, { signal })
  }
  for (const tap of ['touchend', 'click']) addEventListener(tap, crinkle.unlock, { signal, capture: true })
  painter?.canvas.addEventListener('webglcontextlost', onPaperLost, { signal })
  addEventListener('resize', arrange, { signal })
  document.addEventListener('visibilitychange', hush, { signal })
  if (painter) {
    painter.canvas.className = 'paper'
    document.body.append(painter.canvas)
  }
  arrange()
  crinkle.resume()

  return {
    openAny() {
      crinkle.unlock()
      if (auto || gliding() || mode === 'open' || (mode === 'jar' && out)) return
      if (!painter || calm.matches) {
        auto = true
        void (mode === 'ball' && printed ? Promise.resolve(true) : draw()).then((note) => {
          auto = false
          if (stopped) return
          if (note) onOpened()
          else if (mode === 'ball') startMove('return')
          wake()
        })
        return
      }
      measure()
      fingers.clear()
      if (!active) grab(balls[Math.floor(Math.random() * balls.length)])
      auto = true
      wake()
    },
    stop() {
      stopped = true
      cancelAnimationFrame(frame)
      listeners.abort()
      painter?.canvas.remove()
      crinkle.quiet()
      crinkle.rest()
    },
  }
}
