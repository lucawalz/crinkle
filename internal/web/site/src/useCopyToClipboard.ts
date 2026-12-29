import { useEffect, useState } from 'react'

async function writeText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    const written = await navigator.clipboard.writeText(text).then(() => true, () => false)
    if (written) return true
  }
  const field = document.body.appendChild(document.createElement('textarea'))
  field.value = text
  field.readOnly = true
  field.className = 'unseen'
  field.select()
  const written = document.execCommand('copy')
  field.remove()
  return written
}

export function useCopyToClipboard(timeout: number) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(setCopied, timeout, false)
    return () => clearTimeout(timer)
  }, [copied, timeout])

  async function copy(text: string) {
    const written = await writeText(text)
    setCopied(written)
    setFailed(!written)
  }

  return { copied, failed, copy }
}
