import { useState } from 'react'
import { screenshotAddress, type Idea, type PickedIdea, type WaitingShare } from './api.ts'
import { Icon } from './Icon.tsx'
import { JarPick } from './JarPick.tsx'
import type { Jar } from './jars.ts'
import { firstName, type Language, type Messages } from './messages.ts'

const MOST_SCREENSHOTS = 4

type Choice = { jar?: Jar['id']; taken: boolean; title: string }

function nameOf(share: WaitingShare, text: Messages, language: Language): string {
  const titles = share.ideas.map(({ versions }) => versions[language].title)
  if (titles.length) return titles.join(', ')
  const [firstLine] = share.text.split('\n')
  if (firstLine) return firstLine
  if (!share.link) return text.sharedPicture
  return /instagram\.com$/.test(URL.parse(share.link)?.hostname ?? '') ? text.sharedReel : share.link
}

export function WaitingList({ text, language, shares, onOpen }: { text: Messages; language: Language; shares: WaitingShare[]; onOpen: (id: number) => void }) {
  const day = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long' })
  return (
    <>
      <h1>{text.waitingForYou}</h1>
      {!shares.length && <p className="empty">{text.nothingWaits}</p>}
      <ul className="wall waiting">
        {shares.map((share) => (
          <li key={share.id}>
            <button type="button" onClick={() => onOpen(share.id)}>
              <span>
                <b>{nameOf(share, text, language)}</b>
                <small className="mark">{share.reading ? text.stillReading : share.ideas.length ? text.ideasFound(share.ideas.length) : text.nothingRecognised}</small>
                <small>{`${firstName(share.author)}, ${day.format(new Date(share.createdAt))}`}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function SharePage(props: {
  text: Messages
  language: Language
  share: WaitingShare
  onFile: (picks: PickedIdea[]) => void
  onAddText: (added: string, done: () => void) => void
  onAddScreenshot: (picture: File) => void
  onDiscard: () => void
}) {
  const { text, language, share, onAddText, onAddScreenshot, onDiscard } = props
  const [more, setMore] = useState('')
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'long' })

  return (
    <div className="share">
      <h1>{text.whereTo}</h1>
      <small>{`${firstName(share.author)}, ${day.format(new Date(share.createdAt))}`}</small>
      {share.link && (
        <a href={share.link} target="_blank" rel="noreferrer">
          {share.link}
        </a>
      )}
      {share.screenshots.length > 0 && (
        <div className="screenshots">
          {share.screenshots.map((id, i) => (
            <a key={id} href={screenshotAddress(id)} target="_blank" rel="noreferrer">
              <img src={screenshotAddress(id)} alt={text.photo(i + 1, share.screenshots.length)} />
            </a>
          ))}
        </div>
      )}
      {share.reading && <p role="status">{text.stillReading}</p>}
      <Choices key={share.ideas.length} {...props} />
      {share.text && (
        <details className="edit original">
          <summary>
            {text.original}
            <Icon shape="more" />
          </summary>
          <p className="written">{share.text}</p>
        </details>
      )}
      <details className="edit original">
        <summary>
          {text.showMore}
          <Icon shape="more" />
        </summary>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            onAddText(more, () => setMore(''))
          }}
        >
          <label>
            {text.moreText}
            <textarea required value={more} onChange={(event) => setMore(event.target.value)} />
          </label>
          <button type="submit" className="plain">
            {text.readAgain}
          </button>
        </form>
        {share.screenshots.length < MOST_SCREENSHOTS && (
          <label className="plain">
            {text.addScreenshot}
            <input
              className="unseen"
              type="file"
              accept="image/*"
              onChange={({ target }) => {
                const picture = target.files?.[0]
                if (picture) onAddScreenshot(picture)
                target.value = ''
              }}
            />
          </label>
        )}
      </details>
      <button type="button" className="quiet" onClick={() => confirm(text.reallyDiscard) && onDiscard()}>
        {text.discard}
      </button>
    </div>
  )
}

function Choices({ text, language, share, onFile }: { text: Messages; language: Language; share: WaitingShare; onFile: (picks: PickedIdea[]) => void }) {
  const ideas: (Idea | undefined)[] = share.ideas.length ? share.ideas : [undefined]
  const [choices, setChoices] = useState<Choice[]>(() => ideas.map((idea) => ({ jar: !idea || idea.jar === 'unsure' ? undefined : idea.jar, taken: true, title: '' })))
  const change = (at: number, changed: Partial<Choice>) => setChoices(choices.map((choice, i) => (i === at ? { ...choice, ...changed } : choice)))
  const taken = choices.filter((choice) => choice.taken)

  return (
    <form
      className="choices"
      onSubmit={(event) => {
        event.preventDefault()
        onFile(choices.flatMap(({ jar, taken, title }, i) => (taken && jar ? [ideas[i] ? { jar, idea: i } : { jar, title }] : [])))
      }}
    >
      {ideas.map((idea, i) => {
        const { title, text: details } = idea?.versions[language] ?? { title: '', text: '' }
        return (
          <fieldset key={i}>
            {!idea ? (
              <label>
                {text.idea}
                <input required value={choices[i].title} placeholder={text.writeIdea} onChange={(event) => change(i, { title: event.target.value })} />
              </label>
            ) : ideas.length > 1 ? (
              <label className="take">
                <input type="checkbox" checked={choices[i].taken} onChange={(event) => change(i, { taken: event.target.checked })} />
                <b>{title}</b>
              </label>
            ) : (
              <b>{title}</b>
            )}
            {details && <p className="written">{details}</p>}
            {choices[i].taken && !choices[i].jar && <p>{text.whichJar}</p>}
            {choices[i].taken && <JarPick text={text} label={title ? text.jarFor(title) : text.jar} value={choices[i].jar} onPick={({ id }) => change(i, { jar: id })} />}
          </fieldset>
        )
      })}
      <button type="submit" className="primary" disabled={!taken.length || taken.some(({ jar }) => !jar)}>
        {text.intoTheJar(taken.length)}
      </button>
    </form>
  )
}
