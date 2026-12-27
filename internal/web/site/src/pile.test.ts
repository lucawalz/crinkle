import { expect, test } from 'vitest'
import { crumpleOf, seedOf } from './crumple.ts'
import { bowlOf, MOST_BALLS, settle } from './pile.ts'
import { foldsOf, shapeAt } from './unfold.ts'

const ids = Array.from({ length: 200 }, (_, i) => `3f1b1c52-6a0e-4a57-9d0e-${i}`)

test.each([[320, 390], [393, 610], [430, 780]])('notes come to rest inside a bowl on %i by %i, below the rim and without covering each other', (width, height) => {
  const bowl = bowlOf(width, height)
  for (let i = 0; i + MOST_BALLS <= ids.length; i += MOST_BALLS) {
    const bodies = settle(ids.slice(i, i + MOST_BALLS).map(seedOf), bowl)
    for (const [j, a] of bodies.entries()) {
      expect(a.y - bowl.radius).toBeGreaterThan(bowl.rim)
      expect(a.y + bowl.radius).toBeLessThanOrEqual(bowl.floor + 1)
      expect(Math.abs(a.x - bowl.panel / 2)).toBeLessThan(bowl.reach - bowl.radius + 1)
      for (const b of bodies.slice(j + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1.5 * bowl.radius)
    }
  }
})

test('an unfolded note lies flat on the whole screen and a crumpled one stays as small as the ball', () => {
  const [width, height, radius] = [393, 760, 86]
  const folds = foldsOf(seedOf(ids[0]))
  const pose = { x: width / 2, y: height / 2, radius }
  const flat = shapeAt(folds, { ...pose, open: 1 }, width, height)
  folds.creases.forEach(({ u, v }, i) => {
    expect(flat[i].x).toBeCloseTo(u * width)
    expect(flat[i].y).toBeCloseTo(v * height)
    expect(flat[i].z).toBeCloseTo(0)
  })
  for (const { x, y } of shapeAt(folds, { ...pose, open: 0 }, width, height)) expect(Math.hypot(x - pose.x, y - pose.y)).toBeLessThan(1.25 * radius)
})

test('every note is crumpled differently, always the same way, and without spikes', () => {
  const outlines = ids.map((id) => crumpleOf(seedOf(id)).outline)
  expect(new Set(outlines.map(String)).size).toBe(ids.length)
  for (const outline of outlines) {
    for (const [i, reach] of outline.entries()) {
      expect(reach).toBeGreaterThan(0.6)
      expect(reach).toBeLessThan(1.25)
      expect(Math.abs(reach - outline.at(i - 1)!)).toBeLessThan(0.12)
    }
  }
})
