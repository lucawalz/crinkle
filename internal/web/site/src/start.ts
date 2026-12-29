import { animate } from 'motion/mini'
import { paperReady, SPRITE_SHARE } from './paper.ts'
import { isStill } from './slide.ts'
import { snapshot } from './snapshot.ts'
import { createUnfolder, POSES, poseOf } from './unfold.ts'

const UPRIGHT_SECONDS = 0.1
const DEDICATION_MS = 1000
const UNFOLD_MS = 800
const SEEDS = 2 ** 31
const FALL = { duration: 0.56, times: [0, 0.62, 0.8, 1], ease: [[0.5, 0, 0.9, 0.6], 'easeOut', 'easeIn'] as ([number, number, number, number] | 'easeOut' | 'easeIn')[] }
const NEXT_NOTE_SECONDS = 0.032
const REBOUND_PX = 9
const INTO_NECK = 0.65

const endings = new WeakMap<HTMLElement, Promise<void>>()
let newest: Promise<unknown> = Promise.resolve()

export function holdStart(until: Promise<unknown>) {
  newest = until
}

export async function endStart() {
  const start = document.getElementById('start')
  if (!start) return
  if (!endings.has(start)) endings.set(start, finish(start))
  return endings.get(start)
}

async function finish(start: HTMLElement) {
  await Promise.all([newest, new Promise((done) => setTimeout(done, DEDICATION_MS - performance.now()))])
  start.dataset.ending = 'true'
  try {
    if (!isStill()) await unfoldPage(start)
  } finally {
    for (const note of notesInFront()) note.style.visibility = 'visible'
    start.remove()
  }
}

const notesInFront = () => [...document.querySelectorAll<HTMLElement>('.swipe section:not([inert]) .pile > span')]

function fallIn(start: HTMLElement, notes: { box: DOMRect; sprite: HTMLCanvasElement }[]) {
  const falling = notes
    .toSorted((a, b) => b.box.top - a.box.top)
    .map(({ box, sprite }, i) => {
      const copy = document.createElement('canvas')
      copy.className = 'falling'
      copy.width = sprite.width
      copy.height = sprite.height
      copy.getContext('2d')!.drawImage(sprite, 0, 0)
      Object.assign(copy.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
      start.append(copy)
      const aside = (innerWidth / 2 - box.left - box.width / 2) * INTO_NECK
      return animate(
        copy,
        { transform: [`translate(${aside}px, ${-box.bottom}px) rotate(-50deg)`, 'translate(0px, 0px) rotate(0deg)', `translate(0px, ${-REBOUND_PX}px) rotate(4deg)`, 'translate(0px, 0px) rotate(0deg)'] },
        { ...FALL, delay: i * NEXT_NOTE_SECONDS },
      )
    })
  return Promise.all(falling)
}

async function unfoldPage(start: HTMLElement) {
  const ball = start.querySelector('img')
  const page = document.querySelector('main')
  if (!ball || !page) return
  await Promise.all([paperReady, ball.decode()])
  const dedication = start.querySelector('.dedication')
  if (dedication) animate(dedication, { opacity: 0 }, { duration: UPRIGHT_SECONDS })
  await animate(ball, { transform: [getComputedStyle(ball).transform, 'none'] }, { duration: UPRIGHT_SECONDS })
  const paper = createUnfolder()
  if (!paper) return
  const sprite = document.createElement('canvas')
  sprite.width = ball.naturalWidth
  sprite.height = ball.naturalHeight
  sprite.getContext('2d')!.drawImage(ball, 0, 0)
  const notes = notesInFront().flatMap((note) => {
    const drawn = note.querySelector('canvas')
    if (!drawn) return []
    note.style.visibility = 'hidden'
    return [{ box: note.getBoundingClientRect(), sprite: drawn }]
  })
  paper.resize()
  paper.hold(sprite)
  paper.print({ seed: Math.floor(Math.random() * SEEDS), color: 'start', image: await snapshot(page), isPage: true })
  let filling: Promise<unknown> | undefined
  const { left, top, width, height } = ball.getBoundingClientRect()
  const paint = (open: number) => paper.paint({ x: left + width / 2, y: top + height / 2, open, radius: width / 2 / SPRITE_SHARE })
  paint(0)
  start.replaceChildren(paper.canvas)
  await new Promise<void>((done) => {
    let began = 0
    const tick = (now: number) => {
      began ||= now
      const open = (now - began) / UNFOLD_MS
      if (open >= 1) return done()
      paint(Math.max(open, Number.MIN_VALUE))
      if (poseOf(open) === POSES - 1) filling ??= fallIn(start, notes)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  start.style.background = 'none'
  paper.canvas.remove()
  await filling
}
