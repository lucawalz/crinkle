import { useState } from 'react'
import { shrink } from './shrink.ts'

export type ChosenPhoto = { id: string; file: File }

export type Upload = { progress?: { sent: number; total: number }; failed: ChosenPhoto[] }

export const unsentPhotos = new Set<string>()

export function useUploads(send: (note: string, photo: string, image: Blob) => Promise<void>) {
  const [uploads, setUploads] = useState<Record<string, Upload>>({})
  const put = (note: string, upload: Upload) => {
    if (upload.progress || upload.failed.length) unsentPhotos.add(note)
    else unsentPhotos.delete(note)
    setUploads((current) => ({ ...current, [note]: upload }))
  }

  async function upload(note: string, chosen: ChosenPhoto[], kept: ChosenPhoto[]) {
    const failed = [...kept]
    for (const [sent, each] of chosen.entries()) {
      put(note, { progress: { sent, total: chosen.length }, failed: [] })
      try {
        await send(note, each.id, await shrink(each.file))
      } catch {
        failed.push(each)
      }
    }
    put(note, { failed })
  }

  return { uploads, upload, drop: (note: string) => put(note, { failed: [] }) }
}
