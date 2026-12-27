import type { NewNote, Note, Person, Refusal } from './api.ts'

const WAITING = 'waiting-notes'
const PERSON = 'person'
const DRAFT = 'draft'

export type WaitingNote = { person: Person; createdAt: string; note: NewNote; refused?: Refusal }

export type Draft = Pick<Note, 'title' | 'text' | 'link'> & Pick<NewNote, 'place'>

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
    return false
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
  write(PERSON, person)
}

export function forgetPerson() {
  forget(PERSON)
}

export function draft(): Draft {
  return read(DRAFT) ?? { title: '', text: '', link: '' }
}

export function keepDraft(draft: Draft) {
  write(DRAFT, draft)
}

export function forgetDraft() {
  forget(DRAFT)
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
    resting: false,
    waiting: { refused },
  }
}
