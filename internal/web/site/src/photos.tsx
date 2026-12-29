import { useEffect, useRef, useState } from 'react'
import { photoAddress, type Note } from './api.ts'
import type { Messages } from './messages.ts'
import type { ChosenPhoto, Upload } from './uploads.ts'

const MAX_PHOTOS = 5

export function Photos({ text, note, upload, onOpen, onUpload, onDrop }: {
  text: Messages
  note: Note
  upload?: Upload
  onOpen: (photo: string) => void
  onUpload: (chosen: ChosenPhoto[], kept: ChosenPhoto[]) => void
  onDrop: () => void
}) {
  const picker = useRef<HTMLInputElement>(null)
  const progress = upload?.progress
  const missing = upload?.failed.filter(({ id }) => !note.photos.includes(id)) ?? []
  const free = MAX_PHOTOS - note.photos.length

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
        <div>
          <p role="status">{text.uploading(progress.sent + 1, progress.total)}</p>
          <progress aria-label={text.addPhotos} value={progress.total > 1 ? progress.sent : undefined} max={progress.total} />
        </div>
      )}
      {missing.length > 0 && (
        <>
          <p role="alert">{text.notUploaded(missing.length)}</p>
          <nav>
            {free > 0 && (
              <button type="button" className="quiet" onClick={() => onUpload(missing.slice(0, free), missing.slice(free))}>
                {text.retry}
              </button>
            )}
            <button type="button" className="quiet" onClick={onDrop}>
              {text.dropPhotos}
            </button>
          </nav>
        </>
      )}
      {free > 0 && (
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
              if (chosen.length) onUpload(chosen, missing)
            }}
          />
          <button type="button" className="quiet" aria-disabled={Boolean(progress)} onClick={() => progress || picker.current?.click()}>
            {text.addPhotos}
          </button>
          <p className="hint">{text.photosLeft(free)}</p>
        </>
      )}
    </section>
  )
}

export function FullPhoto({ text, note, photo, onDelete }: { text: Messages; note: Note; photo: string; onDelete: () => void }) {
  const image = useRef<HTMLImageElement>(null)
  const [broken, setBroken] = useState(false)

  useEffect(() => image.current?.focus({ preventScroll: true }), [])
  return (
    <>
      <div className="photo-frame">
        {broken ? (
          <p role="alert">{text.photoUnavailable}</p>
        ) : (
          <img ref={image} tabIndex={-1} className="photo" src={photoAddress(note.id, photo)} alt={text.photo(note.photos.indexOf(photo) + 1, note.photos.length)} onError={() => setBroken(true)} />
        )}
      </div>
      <button
        type="button"
        className="quiet"
        onClick={() => {
          if (confirm(text.reallyDeletePhoto)) onDelete()
        }}
      >
        {text.deletePhoto}
      </button>
    </>
  )
}
