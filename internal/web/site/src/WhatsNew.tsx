import { useEffect, useRef } from 'react'
import type { Language, Messages } from './messages.ts'
import { news } from './news.ts'

type Props = { text: Messages; language: Language; versions: string[] }

export function NewsList({ text, language, versions }: Props) {
  return versions.map((version) => (
    <section key={version} className="news">
      <h1>{text.newIn(version)}</h1>
      <ul>
        {news[version][language].map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  ))
}

export function WhatsNew({ onClose, ...props }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    dialog.current?.focus()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="whats-new"
      tabIndex={-1}
      aria-label={props.text.whatsNew}
      onClose={onClose}
      onClick={({ target }) => {
        if (target === dialog.current) onClose()
      }}
    >
      <div>
        <div className="whats-new-text">
          <img src="/icon-192.png" alt="" width="80" height="80" />
          <NewsList {...props} />
        </div>
        <button type="button" className="primary" onClick={onClose}>
          {props.text.gotIt}
        </button>
      </div>
    </dialog>
  )
}
