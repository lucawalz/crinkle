import { expect, test } from 'vitest'
import { crumpleOf, seedOf } from './crumple.ts'
import { bowlOf, roomIn, settle } from './pile.ts'

const ids = Array.from({ length: 200 }, (_, i) => `3f1b1c52-6a0e-4a57-9d0e-${i}`)

test.each([[320, 420], [393, 610], [430, 780]])('notes come to rest inside a bowl of %i by %i without covering each other', (width, height) => {
  const bowl = bowlOf(width, height)
  const bodies = settle(ids.slice(0, roomIn(bowl)).map(seedOf), bowl)
  for (const [i, a] of bodies.entries()) {
    expect(a.y).toBeGreaterThan(bowl.shoulder)
    expect(a.y).toBeLessThanOrEqual(height - bowl.radius)
    expect(a.x).toBeGreaterThan(0)
    expect(a.x).toBeLessThan(width)
    for (const b of bodies.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1.5 * bowl.radius)
  }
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
