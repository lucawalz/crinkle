import type { NewNote, Note, Person, Refusal } from './api.ts'

const WAITING = 'waiting-notes'
const LAST_SEEN = 'last-seen'

export type WaitingNote = { person: number; author: string; createdAt: string; note: NewNote; refused?: Refusal }

export type LastSeen = { person: Person; notes: Note[] }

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

export function lastSeen(): LastSeen | undefined {
  return read(LAST_SEEN)
}

export function rememberSeen(seen: LastSeen) {
  if (!write(LAST_SEEN, seen)) forgetSeen()
}

export function forgetSeen() {
  try {
    localStorage.removeItem(LAST_SEEN)
  } catch {
    return
  }
}

export function waitingNotes(): WaitingNote[] {
  return read<WaitingNote[]>(WAITING) ?? []
}

export function keepWaiting(waiting: WaitingNote): boolean {
  const all = [waiting, ...waitingNotes().filter(({ note }) => note.id !== waiting.note.id)]
  if (write(WAITING, all)) return true
  forgetSeen()
  return write(WAITING, all)
}

export function stopWaiting(id: string) {
  write(WAITING, waitingNotes().filter(({ note }) => note.id !== id))
}

export function asNote({ author, createdAt, note, refused }: WaitingNote): Note {
  return {
    text: '',
    link: '',
    ...note,
    state: 'jar',
    comment: '',
    author,
    createdAt,
    settledAt: null,
    match: note.match ? { ...note.match, about: null, checkedAt: createdAt } : null,
    folded: false,
    resting: false,
    waiting: { refused },
  }
}
