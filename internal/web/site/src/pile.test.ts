import { expect, test } from 'vitest'
import { JARS } from './jars.ts'
import { crumpleOf, seedOf } from './crumple.ts'
import { bowlOf, MOST_BALLS, settle } from './pile.ts'
import { foldsOf } from './folds.ts'
import { POSES, sheetAt } from './unfold.ts'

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

test('a note opens from the size of the ball to nearly the whole screen, pose by pose', () => {
  const [width, height, radius] = [393, 760, 86]
  for (const id of ids) {
    const folds = foldsOf(seedOf(id))
    const poses = Array.from({ length: POSES - 2 }, (_, i) => sheetAt(folds, i + 2, { x: width / 2, y: height / 2 }, width, height))
    const reach = (pose: number[][]) => Math.max(...pose.map(([, y]) => Math.abs(y - height / 2)))
    expect(reach(poses[0])).toBeLessThan(1.35 * radius)
    for (const [i, pose] of poses.slice(1).entries()) expect(reach(pose)).toBeGreaterThan(reach(poses[i]))
    expect(reach(poses.at(-1)!)).toBeGreaterThan(0.47 * height)
    expect(reach(poses.at(-1)!)).toBeLessThanOrEqual(height / 2)
  }
})

test('the folds of a note cover the whole sheet once and always stay the same', () => {
  for (const id of ids) {
    const { spots, faces } = foldsOf(seedOf(id))
    const area = faces.reduce((sum, { corners }) => {
      const [[ax, ay], [bx, by], [cx, cy]] = corners.map((i) => spots[i])
      return sum + Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2
    }, 0)
    expect(area).toBeCloseTo(4)
    expect(foldsOf(seedOf(id)).faces).toEqual(faces)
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

const luminance = (color: string) =>
  [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).reduce((sum, part, i) => sum + (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (one: string, other: string) => {
  const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b)
  return (high + 0.05) / (low + 0.05)
}

test.each(JARS)('the two papers of $id differ in lightness and are easy to read', ({ papers: { light, dark } }) => {
  expect(luminance(light.fill)).toBeGreaterThan(luminance(dark.fill))
  expect(contrast(light.fill, dark.fill)).toBeGreaterThan(3)
  for (const { fill, ink } of [light, dark]) expect(contrast(fill, ink)).toBeGreaterThan(5)
})
