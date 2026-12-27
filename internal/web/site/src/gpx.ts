import type { Point, Route } from './api.ts'

const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_POINTS = 1000
const MIN_LINE_POINTS = 2
const MAX_LATITUDE = 90
const MAX_LONGITUDE = 180
const FINEST_TOLERANCE_METERS = 5
const TOLERANCE_GROWTH = 2
const METERS_PER_DEGREE = 111_320
const DECIMALS = 5

const GPX = 'http://www.topografix.com/GPX/1/1'
const GPX_TYPE = 'application/gpx+xml'
const NOT_IN_FILE_NAMES = /[\s\\/:*?"<>|]+/g

export class RouteTooBigError extends Error {}

export async function readRoute(file: Blob): Promise<Route> {
  if (file.size > MAX_FILE_BYTES) throw new RouteTooBigError()
  const gpx = new DOMParser().parseFromString(await file.text(), 'application/xml')
  if (gpx.querySelector('parsererror')) throw new Error('the file is not XML')
  const recorded = linesOf(gpx, 'trkseg', 'trkpt')
  let route = recorded.length ? recorded : linesOf(gpx, 'rte', 'rtept')
  if (!route.length) throw new Error('the file has no route')
  if (route.length * MIN_LINE_POINTS > MAX_POINTS) throw new RouteTooBigError()
  let tolerance = FINEST_TOLERANCE_METERS
  do {
    route = route.map((line) => simplify(line, tolerance))
    tolerance *= TOLERANCE_GROWTH
  } while (route.flat().length > MAX_POINTS)
  return route.map((line) => line.map(([longitude, latitude]) => [round(longitude), round(latitude)]))
}

function linesOf(gpx: Document, line: string, point: string): Route {
  return [...gpx.querySelectorAll(line)]
    .map((each) => [...each.querySelectorAll(point)].map(pointOf))
    .filter((points) => points.length >= MIN_LINE_POINTS)
}

function pointOf(element: Element): Point {
  const [longitude, latitude] = ['lon', 'lat'].map((name) => parseFloat(element.getAttribute(name) ?? ''))
  const possible = Math.abs(longitude) <= MAX_LONGITUDE && Math.abs(latitude) <= MAX_LATITUDE
  if (!possible) throw new Error('the file has an impossible point')
  return [longitude, latitude]
}

function simplify(line: Point[], tolerance: number): Point[] {
  const last = line.length - 1
  const kept = new Set([0, last])
  const spans = [[0, last]]
  for (const [from, to] of spans) {
    let farthest = 0
    let distance = tolerance
    for (let index = from + 1; index < to; index += 1) {
      const candidate = metersFromLine(line[index], line[from], line[to])
      if (candidate > distance) [farthest, distance] = [index, candidate]
    }
    if (farthest) {
      kept.add(farthest)
      spans.push([from, farthest], [farthest, to])
    }
  }
  return line.filter((_, index) => kept.has(index))
}

function metersFromLine(point: Point, start: Point, end: Point): number {
  const shrinking = Math.cos((start[1] * Math.PI) / 180)
  const [x, y] = [(point[0] - start[0]) * shrinking, point[1] - start[1]]
  const [endX, endY] = [(end[0] - start[0]) * shrinking, end[1] - start[1]]
  const length = endX ** 2 + endY ** 2
  const along = length ? Math.min(1, Math.max(0, (x * endX + y * endY) / length)) : 0
  return Math.hypot(x - along * endX, y - along * endY) * METERS_PER_DEGREE
}

function round(degrees: number): number {
  return Number(degrees.toFixed(DECIMALS))
}

export function gpxFile(name: string, route: Route): File {
  const gpx = document.implementation.createDocument(GPX, 'gpx')
  const add = (parent: Element, tag: string) => parent.appendChild(gpx.createElementNS(GPX, tag))
  const root = gpx.documentElement
  root.setAttribute('version', '1.1')
  root.setAttribute('creator', 'Crinkle')
  const track = add(root, 'trk')
  add(track, 'name').textContent = name
  for (const line of route) {
    const segment = add(track, 'trkseg')
    for (const [longitude, latitude] of line) {
      const point = add(segment, 'trkpt')
      point.setAttribute('lat', String(latitude))
      point.setAttribute('lon', String(longitude))
    }
  }
  return new File([new XMLSerializer().serializeToString(gpx)], `${name.replace(NOT_IN_FILE_NAMES, ' ').trim() || 'Tour'}.gpx`, { type: GPX_TYPE })
}
