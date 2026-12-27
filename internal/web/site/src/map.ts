import { Map, Marker, setWorkerUrl, type ExpressionSpecification, type LngLat, type LngLatLike } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { Position } from './api.ts'
import type { Language, Messages } from './messages.ts'

const STYLE = 'https://tiles.openfreemap.org/styles/liberty'
const GERMANY: LngLatLike = [10.4, 51.2]
const COUNTRY_ZOOM = 4.5
const PLACE_ZOOM = 14
const PIN_COLOR = '#b34a1f'
const ENGLISH_NAME = 'name_en'
const GERMAN_LABEL: ExpressionSpecification = ['coalesce', ['get', 'name:de'], ['get', 'name:latin'], ['get', 'name']]

export type ShownMap = { pin: (at: Position) => void; remove: () => void }

type Options = {
  text: Messages
  language: Language
  place?: Position
  onPin?: (at: Position) => void
  onFail: () => void
}

setWorkerUrl(workerUrl)

export function showMap(container: HTMLElement, { text, language, place, onPin, onFail }: Options): ShownMap {
  const map = new Map({
    container,
    style: STYLE,
    center: place ? [place.longitude, place.latitude] : GERMANY,
    zoom: place ? PLACE_ZOOM : COUNTRY_ZOOM,
    dragRotate: false,
    touchPitch: false,
    doubleClickZoom: !onPin,
    cooperativeGestures: !onPin,
    locale: { 'CooperativeGesturesHandler.MobileHelpText': text.twoFingers, 'Marker.Title': text.place, 'Map.Title': text.map, 'AttributionControl.ToggleAttribution': text.mapCredit },
  })
  map.touchZoomRotate.disableRotation()
  const marker = new Marker({ color: PIN_COLOR, draggable: Boolean(onPin) })
  let pinned: Position | undefined
  let drawn = false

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
  map.on('error', () => {
    if (!drawn) onFail()
  })
  map.on('sourcedata', ({ tile }) => {
    if (tile) drawn = true
  })
  map.on('style.load', () => {
    if (language === 'de') nameInGerman(map)
  })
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

function nameInGerman(map: Map) {
  for (const { id } of map.getStyle().layers) {
    const label = map.getLayoutProperty(id, 'text-field')
    if (JSON.stringify(label ?? '').includes(ENGLISH_NAME)) {
      map.setLayoutProperty(id, 'text-field', GERMAN_LABEL)
    }
  }
}
