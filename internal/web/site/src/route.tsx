import { useRef, useState } from 'react'
import type { NoteChange, Place, Position, Route } from './api.ts'
import { readRoute, RouteTooBigError } from './gpx.ts'
import type { Messages } from './messages.ts'

function startsAt(route: Route | undefined, { latitude, longitude }: Position): boolean {
  const start = route?.[0][0]
  return start?.[0] === longitude && start[1] === latitude
}

export function RouteFile({ text, title, place, route: current, onEdit }: { text: Messages; title: string; place?: Place; route?: Route; onEdit: (change: NoteChange) => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState('')
  const label = current ? text.replaceRoute : text.addRoute

  async function choose(file: File) {
    setProblem('')
    try {
      const route = await readRoute(file)
      const [longitude, latitude] = route[0][0]
      const start = { name: place?.name ?? title, latitude, longitude }
      onEdit(!place || startsAt(current, place) ? { route, place: start } : { route })
    } catch (error) {
      setProblem(error instanceof RouteTooBigError ? text.routeTooBig : text.routeUnreadable)
    }
  }

  return (
    <>
      {problem && <p role="alert">{problem}</p>}
      <input
        ref={picker}
        type="file"
        hidden
        aria-label={label}
        onChange={({ target }) => {
          const file = target.files?.[0]
          if (file) void choose(file)
          target.value = ''
        }}
      />
      <nav>
        <button type="button" className="quiet" onClick={() => picker.current?.click()}>
          {label}
        </button>
        {current && (
          <button type="button" className="quiet" onClick={() => onEdit({ noRoute: true })}>
            {text.removeRoute}
          </button>
        )}
      </nav>
    </>
  )
}
