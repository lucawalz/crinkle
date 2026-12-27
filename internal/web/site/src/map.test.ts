import { expect, test, vi } from 'vitest'
import { showMap } from './map.ts'
import { messages } from './messages.ts'

type Layer = { id: string; type: string; layout?: Record<string, unknown> }

const maplibre = vi.hoisted(() => ({ layers: [] as Layer[], listeners: {} as Record<string, () => void> }))

vi.mock('maplibre-gl', async (original) => ({
  ...(await original<object>()),
  setWorkerUrl: vi.fn(),
  Marker: class {},
  Map: class {
    touchZoomRotate = { disableRotation: vi.fn() }
    on = (event: string, listener: () => void) => (maplibre.listeners[event] = listener)
    getStyle = () => ({ layers: maplibre.layers })
    getLayoutProperty = (id: string, name: string) => layoutOf(id)[name]
    setLayoutProperty = (id: string, name: string, value: unknown) => (layoutOf(id)[name] = value)
  },
}))

function layoutOf(id: string): Record<string, unknown> {
  const { type, layout } = maplibre.layers.find((layer) => layer.id === id)!
  if (type === 'background') throw new Error(`Cannot get layout property on layer type "${type}" which has no layout properties.`)
  return layout!
}

test('a German map relabels its places although the background has no labels', () => {
  const town = { id: 'town', type: 'symbol', layout: { 'text-field': ['get', 'name_en'] } }
  maplibre.layers = [{ id: 'background', type: 'background' }, town]
  showMap(document.createElement('div'), { text: messages.de, language: 'de', onFail: vi.fn() })
  maplibre.listeners['style.load']()
  expect(JSON.stringify(town.layout['text-field'])).toContain('name:de')
})
