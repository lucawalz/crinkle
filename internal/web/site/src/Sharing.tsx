import { AnimatePresence, domAnimation, LazyMotion, MotionConfig } from 'motion/react'
import { span as MotionSpan } from 'motion/react-m'
import { useState } from 'react'
import { me } from './api.ts'
import { CopyIcon } from './CopyIcon.tsx'
import type { Messages } from './messages.ts'
import { useCopyToClipboard } from './useCopyToClipboard.ts'

const SHOWN_CHARACTERS = 4
const HIDDEN = '•'.repeat(8)
const COPIED_MS = 2000
const SWAP = { duration: 0.25 }
const HIDDEN_FACE = { opacity: 0, scale: 0.94, filter: 'blur(4px)' }
const SHOWN_FACE = { opacity: 1, scale: 1, filter: 'blur(0px)' }

type KeyProps = { text: Messages; onCreateKey: (done: (key: string) => void) => void }

export function SharingPage({ text, shortcut, onCreateKey }: KeyProps & { shortcut: string }) {
  return (
    <div className="sharing">
      <h1>{text.sharing}</h1>
      <p>{text.sharingIntro}</p>
      <ol>
        <li>
          <h2>{text.createKey}</h2>
          <p>{text.keyHint}</p>
          <KeyButton text={text} onCreateKey={onCreateKey} />
        </li>
        <li>
          <h2>{text.addShortcut}</h2>
          <p>{text.shortcutHint}</p>
          <a className="shortcut" href={shortcut}>
            <img src="/icon-192.png" alt="" />
            <span>
              <b>Crinkle</b>
              <small>{text.shortcut}</small>
            </span>
            <em>{text.getShortcut}</em>
          </a>
        </li>
        <li>
          <h2>{text.tryShortcut}</h2>
          <p>{text.tryHint}</p>
        </li>
        <li>
          <h2>{text.pinShortcut}</h2>
          <p>{text.favouriteHint}</p>
        </li>
      </ol>
    </div>
  )
}

function KeyButton({ text, onCreateKey }: KeyProps) {
  const [key, setKey] = useState('')
  const { copied, failed, copy } = useCopyToClipboard(COPIED_MS)
  const face = key ? 'masked' : 'create'

  async function create() {
    const hasKey = await me().then((person) => person.hasKey, () => undefined)
    if (hasKey === false || confirm(text.reallyReplaceKey)) onCreateKey(setKey)
  }

  return (
    <MotionConfig reducedMotion="user" transition={SWAP}>
      <LazyMotion features={domAnimation}>
        <button type="button" className="key" aria-label={key ? text.copyKey : undefined} data-copied={copied || undefined} onClick={() => key ? copy(key) : create()}>
          <AnimatePresence initial={false}>
            <MotionSpan key={face} className={face} initial={HIDDEN_FACE} animate={SHOWN_FACE} exit={HIDDEN_FACE}>
              {face === 'create' && text.createKey}
              {face === 'masked' && (
                <>
                  <code>
                    {key.slice(0, SHOWN_CHARACTERS)}
                    <i>{HIDDEN}</i>
                  </code>
                  <CopyIcon />
                </>
              )}
            </MotionSpan>
          </AnimatePresence>
        </button>
      </LazyMotion>
      <p className="unseen" role="status">
        {copied && text.copied}
      </p>
      {failed && (
        <div className="uncopied" role="alert">
          <p>{text.notCopied}</p>
          <code>{key}</code>
        </div>
      )}
    </MotionConfig>
  )
}
