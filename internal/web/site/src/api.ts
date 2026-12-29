import type { Jar, MatchSource } from './jars.ts'
import type { Language } from './messages.ts'

const UNAUTHORIZED = 401
const NOT_FOUND = 404
const CONFLICT = 409
const TOO_LONG = 413
const REQUEST_TIMEOUT_MS = 15_000
const UPLOAD_TIMEOUT_MS = 60_000
export const POSTER_SITE = 'https://image.tmdb.org'
const POSTERS = `${POSTER_SITE}/t/p/w185`
const COVERS = '/api/covers/'

export class SignedOutError extends Error {}
export class TooLongError extends Error {}
export class ServerError extends Error {}
export class RefusedError extends Error {}
export class ChangedError extends RefusedError {}
export class NoteOpenError extends ChangedError {}
export class NothingStreamsError extends RefusedError {}

export class DuplicateError extends Error {
  readonly author: string
  readonly title?: string

  constructor(author: string, title?: string) {
    super()
    this.author = author
    this.title = title
  }
}

async function request(method: string, path: string, content?: unknown, cancel?: AbortSignal): Promise<Response> {
  const upload = content instanceof Blob
  const timeout = AbortSignal.timeout(upload ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
  const response = await fetch(path, { method, body: upload ? content : JSON.stringify(content), signal: cancel ? AbortSignal.any([timeout, cancel]) : timeout })
  if (response.status === UNAUTHORIZED) throw new SignedOutError()
  if (response.status === TOO_LONG) throw new TooLongError()
  if (response.status === NOT_FOUND) throw new ChangedError()
  if (response.status === CONFLICT) {
    const refusal: { error: string; author: string; title?: string } = await response.json()
    if (refusal.error === 'duplicate') throw new DuplicateError(refusal.author, refusal.title)
    if (refusal.error === 'nothing streams') throw new NothingStreamsError()
    throw refusal.error === 'another note is open' ? new NoteOpenError() : new ChangedError()
  }
  if (!response.ok) throw new ServerError(`${method} ${path} answered ${response.status}`)
  return response
}

export type Person = { id: number; name: string; otter?: boolean; shortcut?: string; hasKey?: boolean }

export type Outcome = 'done' | 'jar' | 'binned'

export type State = Outcome | 'open'

export type TitleRef = { kind: 'movie' | 'tv' | 'book'; id: number }

type TitleSummary = { title: string; originalTitle: string; year: string; poster: string; people: string[] }

type TitleTexts = { title?: string; poster?: string; overview: string; genres: string[]; trailer: string }

export type Streaming = { services: string[] | null; others: string[] | null }

export type Position = { latitude: number; longitude: number }

export type Place = Position & { name: string; googleId?: string }

export type Point = [longitude: number, latitude: number]

export type Route = Point[][]

export type FoundPlace = { id: string; name: string; area: string }

export type FoundTitle = TitleRef & TitleSummary

export type TitleAbout = TitleSummary & { runtime: number; rating: number; de: TitleTexts; en: TitleTexts; streaming: Streaming }

export type Note = {
  id: string
  jar: Jar['id']
  state: State
  title: string
  text: string
  link: string
  comment: string
  author: string
  createdAt: string
  settledAt: string | null
  match: (TitleRef & { about: TitleAbout | null; checkedAt: string }) | null
  place: Place | null
  route: Route | null
  photos: string[]
  folded: boolean
  unchecked?: boolean
  original?: string
  versions?: Record<Language, Pick<Note, 'title' | 'text'>> | null
  waiting?: { refused?: Refusal }
}

export type Refusal = { duplicateOf: string } | 'too long'

export type NewNote = Pick<Note, 'id' | 'jar' | 'title'> & Partial<Pick<Note, 'text' | 'link'>> & { match?: TitleRef; place?: Place; route?: Route; createdAt?: string }

export type NoteChange = { jar?: Jar['id'] } & Partial<Pick<Note, 'title' | 'text' | 'link' | 'comment'>> & { match?: TitleRef; place?: Place; noPlace?: true; route?: Route; noRoute?: true }

export type Idea = { jar: Jar['id'] | 'unsure'; versions: Record<Language, Pick<Note, 'title' | 'text'>> }

export type PickedIdea = { jar: Jar['id']; update?: true } & ({ idea: number } | { title: string })

export type WaitingShare = {
  id: number
  author: string
  createdAt: string
  text: string
  link: string
  reading: boolean
  screenshots: number[]
  ideas: Idea[]
}

export function titleOf(note: Note): string {
  const { title, originalTitle = '' } = note.match?.about ?? {}
  return title || (originalTitle.toLowerCase().includes(note.title.trim().toLowerCase()) ? originalTitle : note.title)
}

export function inLanguage(original: Note, language: Language): Note {
  const note = { ...original, ...original.versions?.[language] }
  const about = note.match?.about
  const { title, poster = '' } = about?.[language] ?? {}
  return note.match && about && title !== undefined ? { ...note, match: { ...note.match, about: { ...about, title, poster } } } : note
}

export function refOf({ match }: Note): TitleRef | undefined {
  return match ? { kind: match.kind, id: match.id } : undefined
}

export function isOnMap({ place, state, folded }: Note): boolean {
  return place !== null && state !== 'binned' && !folded
}

export function mentions(note: Note, wanted: string): boolean {
  const about = note.match?.about
  const known = about ? [about.title, about.originalTitle, about.de.title ?? '', about.en.title ?? '', ...about.people] : []
  return [note.title, note.text, note.comment, note.author, note.place?.name ?? '', ...known].some((part) => part.toLowerCase().includes(wanted))
}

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

export async function createShareKey(): Promise<string> {
  const { key }: { key: string } = await (await request('POST', '/api/share-key')).json()
  return key
}

export async function listShares(): Promise<WaitingShare[]> {
  return (await request('GET', '/api/shares')).json()
}

export async function fileShare(id: number, picks: PickedIdea[]): Promise<Note[]> {
  return (await request('POST', `/api/shares/${id}/notes`, picks)).json()
}

export async function addShareText(id: number, text: string): Promise<void> {
  await request('POST', `/api/shares/${id}/text`, { text })
}

export async function addShareScreenshot(id: number, picture: Blob): Promise<void> {
  await request('POST', `/api/shares/${id}/screenshots`, picture)
}

export async function discardShare(id: number): Promise<void> {
  await request('DELETE', `/api/shares/${id}`)
}

export function screenshotAddress(id: number): string {
  return `/api/screenshots/${id}`
}

export async function findTitles(source: MatchSource, query: string, language: Language, cancel: AbortSignal): Promise<FoundTitle[]> {
  return (await request('GET', `/api/${source}?${new URLSearchParams({ query, language })}`, undefined, cancel)).json()
}

export async function findPlaces(query: string, language: string, cancel: AbortSignal): Promise<FoundPlace[]> {
  return (await request('GET', `/api/places?${new URLSearchParams({ query, language })}`, undefined, cancel)).json()
}

export async function locatePlace(id: string, cancel: AbortSignal): Promise<Position & { googleId: string }> {
  return (await request('GET', `/api/places/${id}`, undefined, cancel)).json()
}

export async function addNote(note: NewNote): Promise<Note> {
  return (await request('POST', '/api/notes', note)).json()
}

export async function editNote(id: string, change: NoteChange): Promise<Note> {
  return (await request('PATCH', `/api/notes/${id}`, change)).json()
}

export async function drawNote(jar: Jar['id'], streamingOnly: boolean, author?: string): Promise<Note> {
  const wishes = new URLSearchParams({ ...(streamingOnly && { streaming: 'true' }), ...(author && { author }) })
  return (await request('POST', `/api/jars/${jar}/draw${wishes.size ? `?${wishes}` : ''}`)).json()
}

export async function unfoldNote(id: string): Promise<Note> {
  return (await request('POST', `/api/notes/${id}/unfold`)).json()
}

export async function settleNote({ id, state: from }: Note, state: State): Promise<Note> {
  return (await request('PUT', `/api/notes/${id}/state`, { from, state })).json()
}

export function imageOf(kind: TitleRef['kind'], poster: string): string {
  return kind === 'book' ? COVERS + poster : POSTERS + poster
}

export function photoAddress(note: string, photo: string): string {
  return `/api/notes/${note}/photos/${photo}`
}

export async function addPhoto(note: string, photo: string, image: Blob): Promise<Note> {
  return (await request('PUT', photoAddress(note, photo), image)).json()
}

export async function deletePhoto(note: string, photo: string): Promise<Note> {
  return (await request('DELETE', photoAddress(note, photo))).json()
}
