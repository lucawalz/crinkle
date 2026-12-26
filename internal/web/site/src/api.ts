import type { Jar } from './jars.ts'

const UNAUTHORIZED = 401
const CONFLICT = 409
const TOO_LONG = 413
const REQUEST_TIMEOUT_MS = 15_000

export class SignedOutError extends Error {}
export class TooLongError extends Error {}

export class DuplicateError extends Error {
  readonly author: string

  constructor(author: string) {
    super()
    this.author = author
  }
}

async function request(method: string, path: string, content?: unknown): Promise<Response> {
  const response = await fetch(path, { method, body: JSON.stringify(content), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  if (response.status === UNAUTHORIZED) throw new SignedOutError()
  if (response.status === TOO_LONG) throw new TooLongError()
  if (response.status === CONFLICT) throw new DuplicateError((await response.json()).author)
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`)
  return response
}

export type Person = { name: string }

export type Note = {
  id: string
  jar: Jar['id']
  title: string
  text: string
  link: string
  author: string
  createdAt: string
}

export type NewNote = Pick<Note, 'id' | 'jar' | 'title'>

export type NoteChange = Partial<Pick<Note, 'title' | 'text' | 'link'>>

export async function me(): Promise<Person> {
  return (await request('GET', '/api/me')).json()
}

export async function signOut(): Promise<void> {
  await request('POST', '/api/sign-out')
}

export async function signOutOthers(): Promise<void> {
  await request('POST', '/api/sign-out-others')
}

export async function listNotes(): Promise<Note[]> {
  return (await request('GET', '/api/notes')).json()
}

export async function addNote(note: NewNote): Promise<Note> {
  return (await request('POST', '/api/notes', note)).json()
}

export async function editNote(id: string, change: NoteChange): Promise<Note> {
  return (await request('PATCH', `/api/notes/${id}`, change)).json()
}
