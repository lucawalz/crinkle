import { useState } from 'react'
import Skeleton from 'react-loading-skeleton'
import { imageOf, type TitleRef } from './api.ts'
import { Icon } from './Icon.tsx'

export function Cover({ kind, poster, lazy }: { kind: TitleRef['kind']; poster: string; lazy?: boolean }) {
  const [ended, setEnded] = useState<{ poster: string; shown: boolean }>()
  const state = !poster ? 'missing' : ended?.poster !== poster ? 'loading' : ended.shown ? 'shown' : 'missing'
  const end = (shown: boolean) => setEnded({ poster, shown })
  return (
    <span className="cover" aria-hidden="true">
      {state === 'loading' && <Skeleton />}
      {state === 'missing' ? (
        <Icon shape={kind === 'book' ? 'books' : 'movies'} />
      ) : (
        <img src={imageOf(kind, poster)} alt="" loading={lazy ? 'lazy' : undefined} hidden={state === 'loading' && !lazy} onLoad={() => end(true)} onError={() => end(false)} />
      )}
    </span>
  )
}
