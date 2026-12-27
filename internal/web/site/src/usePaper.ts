import { useEffect, useState } from 'react'
import { paperLoaded, paperReady } from './paper.ts'

export function usePaper(): boolean {
  const [ready, setReady] = useState(paperLoaded)
  useEffect(() => void paperReady.then(setReady), [])
  return ready
}
