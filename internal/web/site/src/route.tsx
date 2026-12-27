import { useRef, useState } from 'react'
import type { NoteChange, Place, Position, Route } from './api.ts'
import { gpxFile, readRoute, RouteTooBigError } from './gpx.ts'
import type { Messages } from './messages.ts'

const DOWNLOAD_STARTS_WITHIN_MS = 60_000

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

export function ExportRoute({ text, title, route }: { text: Messages; title: string; route: Route }) {
  const file = gpxFile(title, route)
  const sharable = navigator.canShare?.({ files: [file] })

  function download() {
    const address = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = address
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(address), DOWNLOAD_STARTS_WITHIN_MS)
  }

  function share() {
    navigator.share({ files: [file] }).catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) download()
    })
  }

  return (
    <button type="button" className="quiet" onClick={sharable ? share : download}>
      {sharable ? text.shareRoute : text.downloadRoute}
    </button>
  )
}
