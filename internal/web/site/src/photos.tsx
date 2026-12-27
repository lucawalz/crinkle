import { useRef, useState } from 'react'
import { photoAddress, type Note } from './api.ts'
import type { Messages } from './messages.ts'
import { shrink } from './shrink.ts'

const MAX_PHOTOS = 5

type Chosen = { id: string; file: File }

export function Photos({ text, note, onOpen, onUpload }: {
  text: Messages
  note: Note
  onOpen: (photo: string) => void
  onUpload: (id: string, photo: Blob) => Promise<void>
}) {
  const [progress, setProgress] = useState<{ sent: number; total: number }>()
  const [failed, setFailed] = useState<Chosen[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const free = MAX_PHOTOS - note.photos.length

  async function upload(chosen: Chosen[]) {
    const missing: Chosen[] = []
    setFailed([])
    for (const [sent, each] of chosen.entries()) {
      setProgress({ sent, total: chosen.length })
      try {
        await onUpload(each.id, await shrink(each.file))
      } catch {
        missing.push(each)
      }
    }
    setProgress(undefined)
    setFailed(missing)
  }

  return (
    <section className="photos">
      {note.photos.length > 0 && (
        <ul>
          {note.photos.map((photo, index) => (
            <li key={photo}>
              <button type="button" onClick={() => onOpen(photo)}>
                <img src={photoAddress(note.id, photo)} alt={text.photo(index + 1, note.photos.length)} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {progress && (
        <p role="status">
          {text.uploading(progress.sent + 1, progress.total)}
          <progress value={progress.sent} max={progress.total} />
        </p>
      )}
      {failed.length > 0 && (
        <>
          <p role="alert">{text.notUploaded(failed.length)}</p>
          <nav>
            {free > 0 && (
              <button type="button" className="quiet" onClick={() => upload(failed.slice(0, free))}>
                {text.retry}
              </button>
            )}
            <button type="button" className="quiet" onClick={() => setFailed([])}>
              {text.dropPhotos}
            </button>
          </nav>
        </>
      )}
      {free > 0 && !progress && failed.length === 0 && (
        <>
          <input
            ref={picker}
            type="file"
            accept="image/*"
            multiple
            hidden
            aria-label={text.addPhotos}
            onChange={({ target }) => {
              const chosen = [...(target.files ?? [])].slice(0, free).map((file) => ({ id: crypto.randomUUID(), file }))
              target.value = ''
              void upload(chosen)
            }}
          />
          <button type="button" className="quiet" onClick={() => picker.current?.click()}>
            {text.addPhotos}
          </button>
          <p className="hint">{text.photosLeft(free)}</p>
        </>
      )}
    </section>
  )
}
