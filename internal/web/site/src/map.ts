import type { Feature, FeatureCollection } from 'geojson'
import {
  LngLatBounds,
  Map,
  Marker,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type LngLat,
  type LngLatLike,
  type MapOptions,
  type PointLike,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { Point, Position, Route } from './api.ts'
import { JARS, type Jar } from './jars.ts'
import type { Language, Messages } from './messages.ts'

const STYLE = 'https://tiles.openfreemap.org/styles/liberty'
const GERMANY: LngLatLike = [10.4, 51.2]
const COUNTRY_ZOOM = 4.5
const PLACE_ZOOM = 14
const PIN_COLOR = '#b34a1f'
const INK = '#4a3226'
const PAPER = '#fffaf0'
const PIN_SIZE = 28
const PIN_SHARPNESS = 3
const PIN_MARGIN = 3
const OUTLINE_WIDTH = 2
const RING_WIDTH = 4
const CHECK_WIDTH = 3
const CHECK_MARK = [[0.32, 0.52], [0.45, 0.66], [0.69, 0.36]]
const EDGE = 50
const CREDIT_HEIGHT = 40
const CLOSEST_ZOOM = 20
const TAP_REACH = 14
const FIT = { padding: { top: EDGE, left: EDGE, right: EDGE, bottom: EDGE + CREDIT_HEIGHT }, maxZoom: PLACE_ZOOM }
const ROUTE = 'route'
const ROUTE_WIDTH = 4
const PLACES = 'places'
const PINS = 'pins'
const GROUPS = 'groups'
const GROUP_SIZES = 'group sizes'
const GROUP_RADIUS = 18
const GROUP_FONT = 'Noto Sans Bold'
const GROUP_TEXT_SIZE = 14
const ENGLISH_NAME = 'name_en'
const GERMAN_LABEL: ExpressionSpecification = ['coalesce', ['get', 'name:de'], ['get', 'name:latin'], ['get', 'name']]

export type ShownMap = { pin: (at: Position) => void; remove: () => void }

type BaseOptions = { text: Messages; language: Language; onFail: () => void }

type PlaceOptions = BaseOptions & { place?: Position; route?: Route; onPin?: (at: Position) => void }

export type Pin = Position & { id: string; jar: Jar['id']; visited: boolean }

export type View = { center: LngLatLike; zoom: number }

type PlacesOptions = BaseOptions & {
  pins: Pin[]
  view?: View
  onMove: (view: View) => void
  onSelect: (ids: string[]) => void
}

export type ShownPlaces = { show: (pins: Pin[]) => void; remove: () => void }

setWorkerUrl(workerUrl)

function openMap(container: HTMLElement, { text, language, onFail }: BaseOptions, options: Partial<MapOptions>): Map {
  const map = new Map({
    container,
    style: STYLE,
    dragRotate: false,
    touchPitch: false,
    locale: { 'CooperativeGesturesHandler.MobileHelpText': text.twoFingers, 'Marker.Title': text.place, 'Map.Title': text.map, 'AttributionControl.ToggleAttribution': text.mapCredit },
    ...options,
  })
  map.touchZoomRotate.disableRotation()
  let drawn = false
  map.on('error', () => {
    if (!drawn) onFail()
  })
  map.on('sourcedata', ({ tile, sourceId }) => {
    if (tile && sourceId !== PLACES && sourceId !== ROUTE) drawn = true
  })
  map.on('style.load', () => {
    if (language === 'de') nameInGerman(map)
  })
  return map
}

export function showMap(container: HTMLElement, { place, route, onPin, ...base }: PlaceOptions): ShownMap {
  const map = openMap(container, base, {
    center: place ? [place.longitude, place.latitude] : GERMANY,
    zoom: place ? PLACE_ZOOM : COUNTRY_ZOOM,
    doubleClickZoom: !onPin,
    cooperativeGestures: !onPin,
    ...(route && { bounds: boundsOf(route.flat()), fitBoundsOptions: FIT }),
  })
  const marker = new Marker({ color: PIN_COLOR, draggable: Boolean(onPin) })
  let pinned: Position | undefined

  function put(position: Position) {
    pinned = position
    marker.setLngLat([position.longitude, position.latitude]).addTo(map)
  }

  function pinByHand(point: LngLat) {
    const { lat, lng } = point.wrap()
    const position = { latitude: lat, longitude: lng }
    put(position)
    onPin?.(position)
  }

  if (place) put(place)
  if (route) {
    map.on('style.load', () => {
      map.addSource(ROUTE, { type: 'geojson', data: { type: 'MultiLineString', coordinates: route } })
      map.addLayer({
        id: ROUTE, type: 'line', source: ROUTE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': PIN_COLOR, 'line-width': ROUTE_WIDTH },
      })
    })
  }
  if (onPin) {
    map.on('click', ({ lngLat, originalEvent }) => {
      const onMarker = originalEvent.target instanceof Node && marker.getElement().contains(originalEvent.target)
      if (!onMarker) pinByHand(lngLat)
    })
    marker.on('dragend', () => pinByHand(marker.getLngLat()))
  }
  return {
    pin(next) {
      if (pinned?.latitude === next.latitude && pinned.longitude === next.longitude) return
      put(next)
      map.jumpTo({ center: [next.longitude, next.latitude], zoom: PLACE_ZOOM })
    },
    remove: () => map.remove(),
  }
}

export function showPlaces(container: HTMLElement, { pins, view, onMove, onSelect, ...base }: PlacesOptions): ShownPlaces {
  const map = openMap(container, base, { center: GERMANY, zoom: COUNTRY_ZOOM, maxZoom: CLOSEST_ZOOM, ...view })
  let shown = pins
  let removed = false
  if (!view && pins.length) {
    map.fitBounds(boundsOf(pins.map(({ longitude, latitude }) => [longitude, latitude])), { ...FIT, animate: false })
  }

  map.on('style.load', () => {
    for (const { id, papers } of JARS) {
      for (const visited of [true, false]) map.addImage(iconOf(id, visited), drawPin(papers.light.fill, visited), { pixelRatio: PIN_SHARPNESS })
    }
    map.addSource(PLACES, { type: 'geojson', data: featuresOf(shown), cluster: true, clusterRadius: 2 * TAP_REACH, clusterMaxZoom: CLOSEST_ZOOM, maxzoom: CLOSEST_ZOOM + 1 })
    map.addLayer({
      id: GROUPS, type: 'circle', source: PLACES, filter: ['has', 'point_count'],
      paint: { 'circle-radius': GROUP_RADIUS, 'circle-color': INK, 'circle-stroke-width': OUTLINE_WIDTH, 'circle-stroke-color': PAPER },
    })
    map.addLayer({
      id: GROUP_SIZES, type: 'symbol', source: PLACES, filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': [GROUP_FONT], 'text-size': GROUP_TEXT_SIZE, 'text-allow-overlap': true },
      paint: { 'text-color': PAPER },
    })
    map.addLayer({
      id: PINS, type: 'symbol', source: PLACES, filter: ['!', ['has', 'point_count']],
      layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true },
    })
  })
  map.on('moveend', () => onMove({ center: map.getCenter(), zoom: map.getZoom() }))
  async function openGroup(group: number, size: number, center: LngLatLike) {
    const source = map.getSource<GeoJSONSource>(PLACES)!
    const [zoom, members] = await Promise.all([source.getClusterExpansionZoom(group), source.getClusterLeaves(group, size, 0)])
    if (removed) return
    if (zoom > CLOSEST_ZOOM) onSelect(idsOf(members))
    else map.easeTo({ center, zoom })
  }

  map.on('click', ({ point }) => {
    if (!map.getLayer(PINS)) return
    const reach: [PointLike, PointLike] = [[point.x - TAP_REACH, point.y - TAP_REACH], [point.x + TAP_REACH, point.y + TAP_REACH]]
    const [group] = map.queryRenderedFeatures(point, { layers: [GROUPS] })
    if (group?.geometry.type === 'Point') {
      const [longitude, latitude] = group.geometry.coordinates
      const { cluster_id, point_count } = group.properties
      openGroup(cluster_id, point_count, [longitude, latitude]).catch(() => onSelect([]))
      return
    }
    onSelect(idsOf(map.queryRenderedFeatures(reach, { layers: [PINS] })))
  })
  return {
    show(next) {
      shown = next
      map.getSource<GeoJSONSource>(PLACES)?.setData(featuresOf(next))
    },
    remove() {
      removed = true
      map.remove()
    },
  }
}

function boundsOf(points: Point[]): LngLatBounds {
  const bounds = new LngLatBounds()
  for (const point of points) bounds.extend(point)
  return bounds
}

function idsOf(features: Feature[]): string[] {
  return [...new Set(features.map(({ properties }) => String(properties?.id)))]
}

function iconOf(jar: Jar['id'], visited: boolean): string {
  return `${jar} ${visited}`
}

function featuresOf(pins: Pin[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: pins.map(({ id, jar, visited, longitude, latitude }) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [longitude, latitude] },
      properties: { id, icon: iconOf(jar, visited) },
    })),
  }
}

function drawPin(color: string, visited: boolean): ImageData {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = PIN_SIZE * PIN_SHARPNESS
  const pen = canvas.getContext('2d')!
  pen.scale(PIN_SHARPNESS, PIN_SHARPNESS)
  pen.arc(PIN_SIZE / 2, PIN_SIZE / 2, PIN_SIZE / 2 - PIN_MARGIN, 0, 2 * Math.PI)
  pen.fillStyle = visited ? PAPER : color
  pen.fill()
  pen.lineWidth = visited ? RING_WIDTH : OUTLINE_WIDTH
  pen.strokeStyle = visited ? color : INK
  pen.stroke()
  if (visited) {
    pen.beginPath()
    for (const [across, down] of CHECK_MARK) pen.lineTo(across * PIN_SIZE, down * PIN_SIZE)
    pen.lineWidth = CHECK_WIDTH
    pen.strokeStyle = INK
    pen.stroke()
  }
  return pen.getImageData(0, 0, canvas.width, canvas.height)
}

function nameInGerman(map: Map) {
  for (const layer of map.getStyle().layers) {
    if (layer.type === 'symbol' && JSON.stringify(layer.layout?.['text-field'] ?? '').includes(ENGLISH_NAME)) {
      map.setLayoutProperty(layer.id, 'text-field', GERMAN_LABEL)
    }
  }
}
