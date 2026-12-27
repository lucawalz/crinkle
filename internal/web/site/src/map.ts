import { Map, Marker, setWorkerUrl, type ExpressionSpecification, type LngLat, type LngLatLike } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { Place, Position } from './api.ts'
import type { Language, Messages } from './messages.ts'

const STYLE = 'https://tiles.openfreemap.org/styles/liberty'
const GERMANY: LngLatLike = [10.4, 51.2]
const COUNTRY_ZOOM = 4.5
const PLACE_ZOOM = 14
const PIN_COLOR = '#b34a1f'
const ENGLISH_NAME = 'name_en'
const GERMAN_LABEL: ExpressionSpecification = ['coalesce', ['get', 'name:de'], ['get', 'name:latin'], ['get', 'name']]

export type ShownMap = { pin: (place: Place) => void; remove: () => void }

type Options = {
  text: Messages
  language: Language
  place?: Place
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
    cooperativeGestures: !onPin,
    locale: { 'CooperativeGesturesHandler.MobileHelpText': text.twoFingers, 'Marker.Title': text.place, 'Map.Title': text.map },
  })
  const marker = new Marker({ color: PIN_COLOR, draggable: Boolean(onPin) })
  const put = ({ latitude, longitude }: Position) => marker.setLngLat([longitude, latitude]).addTo(map)
  let loaded = false

  if (place) put(place)
  map.on('error', () => {
    if (!loaded) onFail()
  })
  map.on('style.load', () => {
    loaded = true
    if (language === 'de') nameInGerman(map)
  })
  if (onPin) {
    map.on('click', ({ lngLat }) => {
      onPin(positionOf(lngLat))
    })
    marker.on('dragend', () => {
      onPin(positionOf(marker.getLngLat()))
    })
  }
  return {
    pin(next) {
      put(next)
      const position: LngLatLike = [next.longitude, next.latitude]
      if (!map.getBounds().contains(position)) map.jumpTo({ center: position, zoom: PLACE_ZOOM })
    },
    remove: () => map.remove(),
  }
}

function positionOf(point: LngLat): Position {
  const { lat, lng } = point.wrap()
  return { latitude: lat, longitude: lng }
}

function nameInGerman(map: Map) {
  for (const { id } of map.getStyle().layers) {
    const label = map.getLayoutProperty(id, 'text-field')
    if (JSON.stringify(label ?? '').includes(ENGLISH_NAME)) {
      map.setLayoutProperty(id, 'text-field', GERMAN_LABEL)
    }
  }
}
