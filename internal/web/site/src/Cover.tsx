import { useState } from 'react'
import Skeleton from 'react-loading-skeleton'
import { imageOf, type TitleRef } from './api.ts'
import { Icon } from './Icon.tsx'

const seen = new Set<string>()

export function Cover({ kind, poster, lazy }: { kind: TitleRef['kind']; poster: string; lazy?: boolean }) {
  const [ended, setEnded] = useState<{ poster: string; shown: boolean }>()
  const known = seen.has(poster)
  const state = !poster ? 'missing' : ended?.poster !== poster ? (known ? 'shown' : 'loading') : ended.shown ? 'shown' : 'missing'
  const end = (shown: boolean) => {
    if (shown) seen.add(poster)
    setEnded({ poster, shown })
  }
  return (
    <span className="cover" aria-hidden="true">
      {state === 'loading' && <Skeleton />}
      {state === 'missing' ? (
        <Icon shape={kind === 'book' ? 'books' : 'movies'} />
      ) : (
        <img src={imageOf(kind, poster)} alt="" decoding={known ? 'sync' : undefined} loading={lazy && !known ? 'lazy' : undefined} hidden={state === 'loading' && !lazy} onLoad={() => end(true)} onError={() => end(false)} />
      )}
    </span>
  )
}
