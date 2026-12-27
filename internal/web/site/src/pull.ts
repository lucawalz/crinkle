import { mix, seedOf } from './crumple.ts'
import { drawBall, drawSheet, ease, type PaperColor } from './paper.ts'
import { clamp, keepInside, tumble, type Body, type BowlSize } from './pile.ts'
import { foldsOf, unfolder, type Folds } from './unfold.ts'

const GRAB_REACH = 1.1
const SIDEWAYS = 1.2
const HAND_WEIGHT = 0.5
const OUT_ABOVE_RIM = 1
const LIFT_ABOVE_RIM = 1.1
const FRAME_MS = 1000 / 60
const SHORTEST_FRAME_MS = 1
const LONGEST_FRAME_MS = 50
const SETTLE_SECONDS = 0.35
const RETURN_SECONDS = 0.55
const AUTO_LIFT_SPEED = 900
const AUTO_OPEN_SECONDS = 1.7
const HELD = { ofWidth: 0.22, largest: 100 }
const OPEN_DISTANCE = 0.45
const COMPLETE_AT = 0.6
const FLAT_AT = 0.995
const OPEN_WITHOUT_NOTE = 0.04

export type BallLook = { id: string; color: PaperColor; author: string }
type Ball = Body & { sprite: HTMLElement; look: BallLook }
type Finger = { x: number; y: number; startX: number; startY: number; offsetX: number; offsetY: number; undecided?: boolean }
type Mode = 'jar' | 'settle' | 'ball' | 'return' | 'open'

export type Printed = { id: string; title: string; color: PaperColor }

export type PullHooks = {
  draw: (author?: string) => Promise<Printed | undefined>
  onOut: (out: boolean) => void
  onOpened: () => void
  onPaperLost: () => void
}

export type Pull = { openAny: () => void; stop: () => void }

export function place(sprite: HTMLElement, { x, y }: Pick<Body, 'x' | 'y'>) {
  sprite.style.transform = `translate(-50%, -50%) translate3d(${x}px, ${y}px, 0)`
}

export function startPull(pile: HTMLElement, looks: BallLook[], spots: Body[], bowl: BowlSize, { draw, onOut, onOpened, onPaperLost }: PullHooks): Pull {
  const painter = unfolder()
  const heldRadius = Math.max(bowl.radius, Math.min(innerWidth * HELD.ofWidth, HELD.largest))
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const balls: Ball[] = spots.map((spot, i) => ({ ...spot, sprite: pile.children[i] as HTMLElement, look: looks[i] }))
  const fingers = new Map<number, Finger>()
  let mode: Mode = 'jar'
  let active: Ball | null = null
  let note: Printed | undefined
  let folds: Folds | undefined
  let radius = bowl.radius
  let out = false
  let auto = false
  let stopped = false
  let open = 0
  let fallSpeed = 0
  let progress = 0
  let from = { x: 0, y: 0, radius: 0 }
  let frame = 0
  let last = 0
  let corner = { left: 0, top: 0 }

  const inBowl = (x: number, y: number) => ({ x: x - corner.left, y: y - corner.top })
  const center = () => inBowl(innerWidth / 2, innerHeight / 2)
  const isOut = (ball: Ball) => ball.y < bowl.rim - OUT_ABOVE_RIM * bowl.radius
  const gliding = () => mode === 'settle' || mode === 'return'

  function measure() {
    const { left, top } = pile.getBoundingClientRect()
    corner = { left, top }
  }

  function hold(ball: Ball, color: PaperColor) {
    const sprite = drawBall(seedOf(ball.look.id), color, heldRadius)
    if (sprite) painter?.hold(sprite)
  }

  function printSheet({ id, title, color }: Printed, ball: Ball) {
    const sheet = document.createElement('canvas')
    drawSheet(sheet, seedOf(id), color, title, { width: innerWidth, height: innerHeight, fold: innerHeight })
    painter?.print(sheet)
    folds = foldsOf(seedOf(id), seedOf(ball.look.id))
  }

  function grab(ball: Ball) {
    active = ball
    radius = bowl.radius
    folds = undefined
    hold(ball, ball.look.color)
    out = false
    note = undefined
    open = 0
  }

  function dropBack() {
    active = null
    auto = false
    out = false
    mode = 'jar'
    onOut(false)
  }

  function startMove(next: 'settle' | 'return') {
    if (!active) return
    from = { x: active.x, y: active.y, radius }
    progress = 0
    fingers.clear()
    mode = next
  }

  function leaveJar(ball: Ball) {
    out = true
    onOut(true)
    void draw(ball.look.author).then((drawn) => {
      if (stopped) return
      note = drawn
      if (drawn) {
        if (drawn.color !== ball.look.color) hold(ball, drawn.color)
        printSheet(drawn, ball)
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
    onOpened()
  }

  function moveInJar(ball: Ball, seconds: number) {
    const [finger] = fingers.values()
    const before = { x: ball.x, y: ball.y }
    if (finger?.undecided) return
    if (finger) {
      const spot = inBowl(finger.x, finger.y)
      ball.x = spot.x + finger.offsetX
      ball.y = spot.y + finger.offsetY
      if (!out && isOut(ball)) leaveJar(ball)
      if (!out) keepInside(ball, bowl)
    } else if (auto) {
      ball.y -= AUTO_LIFT_SPEED * seconds
      ball.x = mix(ball.x, bowl.panel / 2, 1 - Math.exp(-9 * seconds))
      keepInside(ball, bowl)
      if (!out && isOut(ball)) leaveJar(ball)
      if (ball.y < bowl.rim - LIFT_ABOVE_RIM * bowl.radius) startMove('settle')
    }
    ball.vx = mix(ball.vx, (ball.x - before.x) / seconds, HAND_WEIGHT)
    ball.vy = mix(ball.vy, (ball.y - before.y) / seconds, HAND_WEIGHT)
  }

  function unfold(seconds: number) {
    if (fingers.size) {
      const drag = [...fingers.values()].reduce((sum, finger) => sum + Math.hypot(finger.x - finger.startX, finger.y - finger.startY), 0)
      open += (clamp(drag / (innerWidth * OPEN_DISTANCE), 0, 1) - open) * (1 - Math.exp(-22 * seconds))
    } else if (auto) {
      open += seconds / AUTO_OPEN_SECONDS
    } else {
      fallSpeed += 6 * seconds
      open -= fallSpeed * seconds
    }
    open = clamp(open, 0, note ? 1 : OPEN_WITHOUT_NOTE)
    if (open >= FLAT_AT) finish()
  }

  function glide(ball: Ball, seconds: number) {
    progress += seconds / (mode === 'settle' ? SETTLE_SECONDS : RETURN_SECONDS)
    const t = calm.matches ? 1 : ease(clamp(progress, 0, 1))
    const goal = mode === 'settle' ? center() : { x: bowl.panel / 2, y: bowl.rim + bowl.radius }
    ball.x = mix(from.x, goal.x, t)
    ball.y = mix(from.y, goal.y, t)
    radius = mix(from.radius, mode === 'settle' ? heldRadius : bowl.radius, t)
    if (mode === 'return') open *= 1 - t
    if (t < 1) return
    if (mode === 'return') {
      ball.vx = ball.vy = 0
      return dropBack()
    }
    fallSpeed = 0
    mode = 'ball'
  }

  function step(seconds: number): boolean {
    if (active && mode === 'jar') moveInJar(active, seconds)
    else if (active && mode === 'ball') unfold(seconds)
    else if (active && gliding()) glide(active, seconds)
    const solid = mode === 'jar' ? balls : balls.filter((ball) => ball !== active)
    const tumbling = tumble(solid, bowl, active ?? undefined, seconds)
    return Boolean(fingers.size || auto || gliding() || (mode === 'ball' && open > 0) || tumbling)
  }

  function show() {
    for (const ball of balls) {
      ball.sprite.style.visibility = ball === active ? 'hidden' : 'visible'
      place(ball.sprite, ball)
    }
    if (!painter) return
    painter.canvas.classList.toggle('out', out && mode !== 'return')
    painter.canvas.classList.toggle('opening', open > OPEN_WITHOUT_NOTE)
    if (!active) {
      painter.clear()
      return
    }
    painter.paint({ x: active.x + corner.left, y: active.y + corner.top, open, radius }, note?.color ?? active.look.color, folds)
  }

  function tick(now: number) {
    frame = 0
    const seconds = clamp(last ? now - last : FRAME_MS, SHORTEST_FRAME_MS, LONGEST_FRAME_MS) / 1000
    last = now
    const moving = step(seconds)
    if (stopped) return
    show()
    if (moving) frame = requestAnimationFrame(tick)
  }

  function wake() {
    if (frame || stopped) return
    last = 0
    frame = requestAnimationFrame(tick)
  }

  function press(event: PointerEvent) {
    if (!painter || auto) return
    const finger: Finger = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, offsetX: 0, offsetY: 0, undecided: mode === 'jar' && event.pointerType === 'touch' }
    if (mode === 'jar' && !fingers.size && !out) {
      measure()
      const spot = inBowl(finger.x, finger.y)
      const distance = (ball: Ball) => Math.hypot(ball.x - spot.x, ball.y - spot.y)
      const nearest = balls.reduce((best, ball) => (distance(ball) < distance(best) ? ball : best))
      if (distance(nearest) > GRAB_REACH * bowl.radius) return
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
    if (!finger.undecided) return
    const [sideways, upright] = [Math.abs(finger.x - finger.startX), Math.abs(finger.y - finger.startY)]
    if (!sideways && !upright) return
    finger.undecided = false
    if (sideways <= SIDEWAYS * upright) return
    fingers.delete(event.pointerId)
    dropBack()
    wake()
  }

  function release(event: PointerEvent) {
    if (!fingers.delete(event.pointerId) || fingers.size) return
    if (mode === 'jar' && active) {
      if (out) startMove('settle')
      else dropBack()
    } else if (mode === 'ball') {
      fallSpeed = 0
      if (open >= COMPLETE_AT) auto = true
    }
    wake()
  }

  const listeners = new AbortController()
  const { signal } = listeners
  pile.addEventListener('touchmove', (event) => {
    if (active && event.cancelable) event.preventDefault()
  }, { signal, passive: false })
  for (const surface of painter ? [pile, painter.canvas] : [pile]) {
    surface.addEventListener('pointerdown', press, { signal })
    surface.addEventListener('pointermove', drag, { signal })
    surface.addEventListener('pointerup', release, { signal })
    surface.addEventListener('pointercancel', release, { signal })
  }
  if (painter) {
    painter.canvas.addEventListener('webglcontextlost', onPaperLost, { signal })
    painter.canvas.className = 'paper'
    painter.resize()
    document.body.append(painter.canvas)
  }
  measure()
  show()

  return {
    openAny() {
      if (auto || gliding() || mode === 'open' || (mode === 'jar' && out)) return
      if (!painter || calm.matches || !balls.length) {
        auto = true
        void (mode === 'ball' && note ? Promise.resolve(note) : draw()).then((drawn) => {
          auto = false
          if (stopped) return
          if (drawn) onOpened()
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
      balls.forEach(({ sprite }, i) => {
        sprite.style.visibility = 'visible'
        place(sprite, spots[i])
      })
    },
  }
}
