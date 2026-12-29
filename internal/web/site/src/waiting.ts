import type { NewNote, Note, NoteChange, Person, Refusal } from './api.ts'

const WAITING = 'waiting-notes'
const PERSON = 'person'
const NOTES = 'notes'
const BUILD = import.meta.url
const DRAFTS = 'draft'
const CHANGES = 'unsaved-changes'
const WRITER = 'writer'
const SEEN_NEWS = 'seen-news'

export type WaitingNote = { person: Person; createdAt: string; note: NewNote; refused?: Refusal }

export type Draft = Pick<Note, 'title' | 'text' | 'link'> & Pick<NewNote, 'place'>

type Drafts = Partial<Record<Note['jar'], Draft>>

type Changes = Record<string, NoteChange>

function read<Value>(key: string): Value | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    if (read(NOTES) === undefined) return false
    forget(NOTES)
    return key !== NOTES && write(key, value)
  }
}

function forget(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    return
  }
}

export function knownPerson(): Person | undefined {
  return read(PERSON)
}

export function rememberPerson(person: Person) {
  if ((read<number>(WRITER) ?? person.id) !== person.id) forgetDrafts()
  write(WRITER, person.id)
  write(PERSON, person)
}

export function knownNotes(): Note[] | undefined {
  const known = read<{ build: string; notes: Note[] }>(NOTES)
  return known?.build === BUILD ? known.notes : undefined
}

export function rememberNotes(notes: Note[]) {
  write(NOTES, { build: BUILD, notes })
  const changes = Object.entries(read<Changes>(CHANGES) ?? {})
  const kept = changes.filter(([form]) => notes.some(({ id }) => form.endsWith(id)))
  if (kept.length < changes.length) write(CHANGES, Object.fromEntries(kept))
}

export function forgetPerson() {
  forget(PERSON)
  forget(NOTES)
}

export function seenNews(): string | undefined {
  return read(SEEN_NEWS)
}

export function rememberNews(version: string) {
  write(SEEN_NEWS, version)
}

export function draftOf(jar: Note['jar']): Draft {
  return read<Drafts>(DRAFTS)?.[jar] ?? { title: '', text: '', link: '' }
}

export function keepDraft(jar: Note['jar'], draft?: Draft) {
  write(DRAFTS, { ...read<Drafts>(DRAFTS), [jar]: draft })
}

export function hasDraft(jar: Note['jar']): boolean {
  const { title, text, link, place } = draftOf(jar)
  return Boolean((title + text + link).trim() || place)
}

export function forgetDrafts() {
  forget(DRAFTS)
  forget(CHANGES)
}

export function changeOf(form: string): NoteChange {
  return read<Changes>(CHANGES)?.[form] ?? {}
}

export function keepChange(form: string, change: NoteChange = {}) {
  const kept = Object.keys(change).length ? change : undefined
  const changes = { ...read<Changes>(CHANGES), [form]: kept }
  if (!write(CHANGES, changes)) write(CHANGES, { ...changes, [form]: { ...kept, route: undefined } })
}

export function waitingNotes(): WaitingNote[] {
  return read<WaitingNote[]>(WAITING) ?? []
}

export function keepWaiting(waiting: WaitingNote): boolean {
  void navigator.storage?.persist?.()
  return write(WAITING, [waiting, ...waitingNotes().filter(({ note }) => note.id !== waiting.note.id)])
}

export function markRefused(id: string, refused: Refusal) {
  write(WAITING, waitingNotes().map((each) => (each.note.id === id ? { ...each, refused } : each)))
}

export function stopWaiting(id: string) {
  write(WAITING, waitingNotes().filter(({ note }) => note.id !== id))
}

export function asNote({ person, createdAt, note, refused }: WaitingNote): Note {
  return {
    text: '',
    link: '',
    ...note,
    state: 'jar',
    comment: '',
    author: person.name,
    createdAt,
    settledAt: null,
    match: note.match ? { ...note.match, about: null, checkedAt: createdAt } : null,
    place: note.place ?? null,
    route: note.route ?? null,
    photos: [],
    folded: false,
    waiting: { refused },
  }
}
