import { useRef, useState } from 'react'
import { titleOf, type Note, type NoteChange, type Position, type Route } from './api.ts'
import { readRoute, RouteTooBigError } from './gpx.ts'
import type { Messages } from './messages.ts'

function startsAt(route: Route | null, { latitude, longitude }: Position): boolean {
  const start = route?.[0][0]
  return start?.[0] === longitude && start[1] === latitude
}

export function RouteFile({ text, note, onEdit }: { text: Messages; note: Note; onEdit: (change: NoteChange) => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState('')
  const label = note.route ? text.replaceRoute : text.addRoute

  async function choose(file: File) {
    setProblem('')
    try {
      const route = await readRoute(file)
      const [longitude, latitude] = route[0][0]
      const place = { name: note.place?.name ?? titleOf(note), latitude, longitude }
      onEdit(!note.place || startsAt(note.route, note.place) ? { route, place } : { route })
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
        {note.route && (
          <button
            type="button"
            className="quiet"
            onClick={() => {
              if (confirm(text.reallyRemoveRoute)) onEdit({ noRoute: true })
            }}
          >
            {text.removeRoute}
          </button>
        )}
      </nav>
    </>
  )
}
