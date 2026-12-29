import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { changeOf, keepChange, keepWaiting, rememberNotes, waitingNotes } from './waiting.ts'
import { App, REFRESH_AFTER_MS, RETRY_AFTER_MS, UNDO_MS } from './App.tsx'
import type { Note, NoteChange, Route } from './api.ts'
import { readRoute } from './gpx.ts'
import { TYPING_PAUSES_MS } from './jars.ts'
import { bowlOf } from './pile.ts'

type Answer = { status: number; body?: unknown }

const signedIn: Answer = { status: 200, body: { id: 1, name: 'Alex' } }
const signedOut: Answer = { status: 401, body: { error: 'signed out' } }

const lighthouse = {
  id: '3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0001',
  jar: 'movies',
  state: 'jar',
  title: 'Der Leuchtturm',
  text: 'Mit Untertiteln\nund Popcorn',
  link: 'https://example.com/leuchtturm',
  author: 'Alex',
  comment: '',
  createdAt: '2026-10-05T18:30:00Z',
  settledAt: null,
  match: null,
  place: null,
  route: null,
  photos: [],
  folded: false,
}
const moon = { ...lighthouse, id: '3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0002', title: 'Papiermond', text: '', link: '', author: 'Robin' }
const openMoon = { ...moon, state: 'open' }
const doneMoon = { ...moon, state: 'done', settledAt: '2026-11-20T18:30:00Z' }
const binnedMoon = { ...moon, state: 'binned', settledAt: '2026-11-20T18:30:00Z' }
const settleMoon = `PUT /api/notes/${moon.id}/state`
const recipe = { ...lighthouse, id: '3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0003', jar: 'cooking', title: 'Omas Pfannkuchen', text: '', link: '' }
const drawMovies = 'POST /api/jars/movies/draw'
const duplicate: Answer = { status: 409, body: { error: 'duplicate', author: 'Robin' } }

const map = vi.hoisted(() => ({ showMap: vi.fn(), pin: vi.fn(), remove: vi.fn(), showPlaces: vi.fn(), show: vi.fn() }))
vi.mock('./map.ts', () => ({ showMap: map.showMap, showPlaces: map.showPlaces }))

const shrink = vi.hoisted(() => vi.fn())
vi.mock('./shrink.ts', () => ({ shrink }))

const slideLater = vi.hoisted(() => vi.fn())
vi.mock('motion', () => ({
  animateView: (change: () => void) => {
    slideLater(change)
    const view = { old: () => view, new: () => view, add: () => view, finished: Promise.resolve() }
    return Object.assign(Promise.resolve({ finished: Promise.resolve() }), view)
  },
}))

vi.mock('./news.json', () => ({
  default: {
    '0.9.0': { en: ['Nine'], de: ['Neun'] },
    '0.10.0': { en: ['Ten'], de: ['Zehn'] },
    '0.8.0': { en: ['Eight'], de: ['Acht'] },
    '0.7.0': { en: ['Seven'], de: ['Sieben'] },
  },
}))

let answers: Record<string, Answer | 'offline'>
let held: Record<string, Promise<void>>
let sent: { request: string; content: Record<string, unknown> }[]

function speak(...languages: string[]) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages)
}

beforeEach(() => {
  for (const mock of Object.values(map)) mock.mockReset()
  map.showMap.mockReturnValue({ pin: map.pin, remove: map.remove })
  map.showPlaces.mockReturnValue({ show: map.show, remove: map.remove })
  shrink.mockReset().mockImplementation((file: File) => Promise.resolve(file))
  localStorage.clear()
  sent = []
  held = {}
  answers = { 'GET /api/me': signedIn, 'GET /api/notes': { status: 200, body: [lighthouse, moon] }, 'GET /api/shares': { status: 200, body: [] }, 'POST /api/sign-out': { status: 204 }, 'POST /api/sign-out-others': { status: 204 } }
  speak('en-GB')
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  history.replaceState(null, '', '/')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('matchMedia', () => ({ addEventListener() {}, matches: false }))
  vi.stubGlobal('scrollTo', () => Promise.resolve())
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    const request = `${init?.method ?? 'GET'} ${path}`
    if (init?.body) sent.push({ request, content: init.body instanceof Blob ? {} : JSON.parse(String(init.body)) })
    const answer = answers[request]
    await held[request]
    if (answer === undefined || answer === 'offline') throw new TypeError('Load failed')
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status })
  }))
})

const A_FEW_FRAMES_MS = 100

afterEach(() => {
  cleanup()
  // jsdom never draws again when its frame timer is left behind in the fake clock.
  if (vi.isFakeTimers()) vi.advanceTimersByTime(A_FEW_FRAMES_MS)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const press = async (name: string | RegExp) => {
  const reachable = (button: HTMLElement) => !button.closest('[inert]')
  const [button, ...others] = await vi.waitFor(() => {
    const found = screen.getAllByRole('button', { name }).filter(reachable)
    if (!found.length) throw new Error(`no button ${name} in front`)
    return found
  })
  expect(others).toEqual([])
  fireEvent.click(button)
}

const listed = () => [...screen.getByRole('list').querySelectorAll('li b')].map((title) => title.textContent)

const saveAsMovie = () => press('Save as typed')

const saveIn = async (jar: string | RegExp, idea: string) => {
  await press(jar)
  await write('Idea', idea)
  await press('Save')
}

const write = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } })

function comeBack() {
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
}

function comeOnline() {
  dispatchEvent(new Event('offline'))
  dispatchEvent(new Event('online'))
}

function hold(request: string): () => void {
  let release = () => {}
  held[request] = new Promise((resolve) => {
    release = resolve
  })
  return release
}

function holds(...notes: unknown[]) {
  answers['GET /api/notes'] = { status: 200, body: notes }
}

test('the paper ball waits in front until the notes are there', async () => {
  const ball = document.body.appendChild(document.createElement('div'))
  ball.id = 'start'
  render(<App />)
  expect(ball.isConnected).toBe(true)
  await screen.findByRole('button', { name: 'New idea' })
  await vi.waitFor(() => expect(ball.isConnected).toBe(false))
})

test('people are shown with their first name only', async () => {
  holds({ ...recipe, author: 'Robin Muster' })
  answers['GET /api/me'] = { status: 200, body: { id: 1, name: 'Alex Muster' } }
  render(<App />)
  await press('Account')
  expect(screen.getByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
  cleanup()
  render(<App />)
  await openJar('Cooking')
  expect((await screen.findByRole('button', { name: /Omas Pfannkuchen/ })).textContent).toContain('Robin, ')
  await press(/Omas Pfannkuchen/)
  expect(screen.getByText(/^Robin, /)).toBeTruthy()
})

function updatedFrom(version?: string) {
  localStorage.setItem('person', JSON.stringify(signedIn.body))
  if (version) localStorage.setItem('seen-news', JSON.stringify(version))
}

const headingsIn = (container: HTMLElement) => within(container).getAllByRole('heading').map(({ textContent }) => textContent)

test('what is new is shown once after an update', async () => {
  updatedFrom()
  render(<App />)
  expect(headingsIn(await screen.findByRole('dialog', { name: 'What’s new' }))).toEqual(['What’s new in 0.10.0'])
  expect(screen.getByText('Ten')).toBeTruthy()
  await press('Got it')
  expect(screen.queryByRole('dialog')).toBeNull()
  cleanup()
  render(<App />)
  await screen.findByRole('heading', { name: 'Movies & series' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('what is new waits until the start is over', async () => {
  updatedFrom('0.9.0')
  const ball = document.body.appendChild(document.createElement('div'))
  ball.id = 'start'
  render(<App />)
  await screen.findByRole('button', { name: 'New idea' })
  expect(ball.isConnected).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  await screen.findByRole('dialog')
  expect(ball.isConnected).toBe(false)
})

test('skipped versions are shown together, the newest first', async () => {
  speak('de')
  updatedFrom('0.8.0')
  render(<App />)
  expect(headingsIn(await screen.findByRole('dialog'))).toEqual(['Neu in 0.10.0', 'Neu in 0.9.0'])
  expect(screen.getByText('Neun')).toBeTruthy()
})

test('after many skipped versions only the three newest are shown', async () => {
  updatedFrom('0.6.0')
  render(<App />)
  expect(headingsIn(await screen.findByRole('dialog'))).toEqual(['What’s new in 0.10.0', 'What’s new in 0.9.0', 'What’s new in 0.8.0'])
})

test('someone signing in for the first time finds the news only on the account page', async () => {
  render(<App />)
  await press('Account')
  expect(screen.queryByRole('dialog')).toBeNull()
  await press('What’s new')
  expect(headingsIn(screen.getByRole('main'))).toEqual(['What’s new in 0.10.0', 'What’s new in 0.9.0', 'What’s new in 0.8.0', 'What’s new in 0.7.0'])
  cleanup()
  render(<App />)
  await screen.findByRole('heading', { name: 'Movies & series' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('an empty jar keeps its list button and opens an empty list', async () => {
  holds()
  render(<App />)
  await press('See all notes')
  expect(screen.getByText('Nothing in here yet.')).toBeTruthy()
})

test('a signed-in person sees their name on the account page', async () => {
  render(<App />)
  await press('Account')
  expect(await screen.findByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
})

test('a server error while saving is not called a missing connection', async () => {
  answers['POST /api/sign-out-others'] = { status: 502 }
  render(<App />)
  await press('Account')
  await press('Sign out my other devices')
  expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong at Crinkle. Try again in a moment.')
})

test('without a session the sign-in page opens', async () => {
  answers['GET /api/me'] = signedOut
  render(<App />)
  const link = await screen.findByRole('link', { name: 'Sign in with Google' })
  expect(link.getAttribute('href')).toBe('/auth/sign-in')
  expect(screen.queryByRole('alert')).toBeNull()
})

test.each([
  ['refused', 'This Google account has no access to Crinkle.'],
  ['failed', 'Signing in did not work. Please try again.'],
])('a sign-in that was %s is explained once', async (outcome, message) => {
  answers['GET /api/me'] = signedOut
  history.replaceState(null, '', `/?sign-in=${outcome}`)
  render(<App />)
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(location.search).toBe('')
})

test('signing out opens the sign-in page', async () => {
  render(<App />)
  await press('Account')
  await press('Sign out')
  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeTruthy()
})

test('signing out other devices is confirmed and keeps this one signed in', async () => {
  render(<App />)
  await press('Account')
  await press('Sign out my other devices')
  expect((await screen.findByRole('status')).textContent).toBe('Your other devices are signed out.')
  expect(screen.getByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
})

test('a session that ended meanwhile opens the sign-in page', async () => {
  render(<App />)
  await press('Account')
  const button = await screen.findByRole('button', { name: 'Sign out my other devices' })
  answers['POST /api/sign-out-others'] = signedOut
  fireEvent.click(button)
  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeTruthy()
})

test('one person finds an otter and an egg that opens after a few taps', async () => {
  answers['GET /api/me'] = { status: 200, body: { id: 2, name: 'Robin', otter: true } }
  render(<App />)
  await press('Account')
  const bubble = () => document.querySelector('.egg [role=status]')!.textContent
  for (let tap = 0; tap < 3; tap++) await press('An egg')
  expect(bubble()).toBe('')
  await press('An egg')
  const first = bubble()
  expect(first).not.toBe('')
  await press('An egg')
  expect(bubble()).toBe('')
  for (let tap = 0; tap < 4; tap++) await press('An egg')
  expect(bubble()).not.toBe('')
  expect(bubble()).not.toBe(first)
})

test('everyone else has no egg, and without a shortcut there is no sharing page', async () => {
  render(<App />)
  await press('Account')
  expect(screen.queryByRole('button', { name: 'Share to Crinkle' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'An egg' })).toBeNull()
})

test('a failed sign-out is reported and does not look signed out', async () => {
  answers['POST /api/sign-out'] = 'offline'
  render(<App />)
  await press('Account')
  await press('Sign out')
  expect((await screen.findByRole('alert')).textContent).toBe('Crinkle cannot be reached.')
  expect(screen.getByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
})

test.each<[Answer | 'offline', string]>([
  ['offline', 'Crinkle cannot be reached.'],
  [{ status: 500 }, 'Something went wrong at Crinkle. Try again in a moment.'],
])('a failed start (%j) says why and offers another try', async (answer, message) => {
  answers['GET /api/me'] = answer
  render(<App />)
  const retry = await screen.findByRole('button', { name: 'Try again' })
  expect(screen.getByText(message)).toBeTruthy()
  answers['GET /api/me'] = signedIn
  fireEvent.click(retry)
  expect(await screen.findByRole('heading', { name: 'Crinkle' })).toBeTruthy()
  expect(await screen.findByRole('heading', { name: 'Movies & series' })).toBeTruthy()
})

test.each([
  [['de-DE', 'en'], 'de', 'Mit Google anmelden'],
  [['fr-FR', 'de-AT', 'en'], 'de', 'Mit Google anmelden'],
  [['en-US', 'de'], 'en', 'Sign in with Google'],
  [['fr-FR'], 'en', 'Sign in with Google'],
])('the page follows the browser languages %j', async (languages, language, label) => {
  speak(...languages)
  answers['GET /api/me'] = signedOut
  render(<App />)
  expect(await screen.findByRole('link', { name: label })).toBeTruthy()
  expect(document.documentElement.lang).toBe(language)
})

test('the app opens on the shelf with the movies in front', async () => {
  render(<App />)
  expect(await screen.findByRole('heading', { name: 'Movies & series' })).toBeTruthy()
  expect(screen.getByText('2 notes')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Movies & series' }).closest('[inert]')).toBeNull()
  expect(screen.getByRole('heading', { name: 'Books' }).closest('[inert]')).not.toBeNull()
})

test('a jar looks fuller the more notes it holds', async () => {
  const balls: number[] = []
  for (const count of [0, 1, 5]) {
    holds(...Array.from({ length: count }, (_, i) => ({ ...moon, id: String(i) })))
    render(<App />)
    await screen.findByRole('heading', { name: 'Movies & series' })
    balls.push(screen.getByRole('main').querySelectorAll('.pile > span').length)
    cleanup()
  }
  expect(balls).toEqual([0, 1, 5])
})

test('an idea is saved with plus, typing and saving', async () => {
  answers['POST /api/notes'] = { status: 201, body: { ...moon, id: 'new', title: ' Nachtzug ' } }
  render(<App />)
  await press('New idea')
  await write('Idea', ' Nachtzug ')
  await saveAsMovie()
  expect((await screen.findByRole('status')).textContent).toBe('It is in the jar “Movies & series”.')
  expect(screen.getByText('3 notes')).toBeTruthy()
  expect(sent).toEqual([{ request: 'POST /api/notes', content: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), jar: 'movies', title: ' Nachtzug ' } }])
})

test('the jar that was in front is already chosen', async () => {
  answers['POST /api/notes'] = { status: 201, body: { ...moon, id: 'new', title: 'Nachtzug' } }
  render(<App />)
  await press('See all notes')
  await press('New idea')
  await write('Idea', 'Nachtzug')
  expect(screen.getByRole('button', { pressed: true }).textContent).toBe('Movies & series')
  await press('Save as typed')
  expect(await screen.findByRole('button', { name: /Nachtzug/ })).toBeTruthy()
  expect(sent[0].content.jar).toBe('movies')
})

test('an empty idea is not sent', async () => {
  render(<App />)
  await press('New idea')
  await write('Idea', '  ')
  expect(screen.queryByRole('button', { name: 'Save as typed' })).toBeNull()
  await saveIn('Cooking', '  ')
  expect(sent).toEqual([])
  expect(document.activeElement).toBe(screen.getByLabelText('Idea'))
  expect(screen.getByRole('alert').textContent).toBe('Nothing written yet.')
  await write('Idea', 'Ramen')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('an edit without a title says so and is not sent', async () => {
  await editLighthouse()
  await write('Idea', ' ')
  await press('Save')
  expect(screen.getByRole('alert').textContent).toBe('Nothing written yet.')
  expect(sent).toEqual([])
})

const bringToFront = async (name: string) => {
  const jar = await screen.findByRole('button', { name })
  if (jar.getAttribute('aria-pressed') !== 'true') fireEvent.click(jar)
}

const openJar = async (name: string) => {
  await bringToFront(name)
  await press('See all notes')
}

const waitingRamen = async () => {
  answers['POST /api/notes'] = 'offline'
  render(<App />)
  await press('New idea')
  await saveIn('Cooking', 'Ramen')
}

test('without a connection a note waits on the phone, marked, and is sent once online', async () => {
  await waitingRamen()
  expect((await screen.findByRole('status')).textContent).toBe('This could not be sent yet. The note is kept on this phone and sent later.')
  await openJar('Cooking')
  expect((await screen.findByRole('button', { name: /Ramen/ })).textContent).toContain('Waiting to be sent')
  answers['POST /api/notes'] = { status: 201, body: { ...recipe, title: 'Ramen' } }
  comeOnline()
  await vi.waitFor(() => expect(screen.queryByText('Waiting to be sent')).toBeNull())
  expect(screen.getByRole('button', { name: /Ramen/ })).toBeTruthy()
  expect(sent).toHaveLength(2)
  expect(sent[1].content).toEqual({ ...sent[0].content, createdAt: expect.stringMatching(/^\d{4}-.*Z$/) })
})

test('the app opens with the last known notes while loading and without a connection, and takes new ideas', async () => {
  render(<App />)
  await screen.findByText('2 notes')
  cleanup()
  answers = {}
  render(<App />)
  expect(screen.getByText('2 notes')).toBeTruthy()
  cleanup()
  await waitingRamen()
  await screen.findByRole('status')
  await openJar('Cooking')
  expect(screen.getByRole('button', { name: /Ramen/ })).toBeTruthy()
})

test('notes stored by another version of the app are not shown', async () => {
  render(<App />)
  await screen.findByText('2 notes')
  cleanup()
  localStorage.setItem('notes', JSON.stringify({ ...JSON.parse(localStorage.getItem('notes')!), build: 'older' }))
  answers = {}
  render(<App />)
  expect(await screen.findAllByText('Not loaded yet')).toHaveLength(1)
})

test('a new idea takes the room of the stored notes when the phone is full', () => {
  rememberNotes([lighthouse as Note])
  const setItem = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (this.getItem('notes') !== null) throw new DOMException('full', 'QuotaExceededError')
    setItem.call(this, key, value)
  })
  const idea = { person: { id: 1, name: 'Alex' }, createdAt: '2026-12-28T10:00:00Z', note: { id: 'new', jar: 'cooking' as const, title: 'Ramen' } }
  expect(keepWaiting(idea)).toBe(true)
  expect(waitingNotes()).toEqual([idea])
})

test('a waiting note cannot be drawn, chosen or edited, but thrown away', async () => {
  await waitingRamen()
  await screen.findByRole('status')
  await bringToFront('Cooking')
  expect(screen.getByText('1 note').closest('[inert]')).toBeNull()
  expect(screen.queryAllByRole('button', { name: 'Draw a note' }).filter((button) => !button.closest('[inert]'))).toEqual([])
  await press('See all notes')
  await press(/Ramen/)
  for (const name of ['Choose this one', 'Done', 'Edit']) expect(screen.queryByRole('button', { name })).toBeNull()
  await press('Throw away')
  expect(await screen.findByText('Nothing in here yet.')).toBeTruthy()
  answers['POST /api/notes'] = { status: 201, body: recipe }
  comeOnline()
  await new Promise((resolve) => setTimeout(resolve))
  expect(sent).toHaveLength(1)
})

test.each<[string, Answer, string]>([
  ['a duplicate', duplicate, 'This is already in the jar, added by Robin.'],
  ['a note that is too long', { status: 413, body: { error: 'note too long' } }, 'That is too long. Please shorten it.'],
])('%s is explained and the text stays', async (_, answer, message) => {
  answers['POST /api/notes'] = answer
  render(<App />)
  await press('New idea')
  await write('Idea', 'papiermond')
  await saveAsMovie()
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(screen.getByLabelText<HTMLTextAreaElement>('Idea').value).toBe('papiermond')
})

test('without room on the phone, trying again sends the same note and a changed idea a new one', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  answers['POST /api/notes'] = 'offline'
  render(<App />)
  await press('New idea')
  for (const [idea, sends] of [['Ramen', 1], ['Ramen', 2], ['Ramen mit Ei', 3]] as const) {
    await saveIn('Cooking', idea)
    await vi.waitFor(() => expect(sent).toHaveLength(sends))
    expect((await screen.findByRole('alert')).textContent).toBe('Crinkle cannot be reached.')
  }
  const [first, second, third] = sent.map(({ content }) => content.id)
  expect(second).toBe(first)
  expect(third).not.toBe(first)
})

test('a waiting note survives an ended session and is sent only for the person who wrote it', async () => {
  answers['POST /api/notes'] = signedOut
  render(<App />)
  await press('New idea')
  await saveIn('Cooking', 'Ramen')
  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe('The note is kept on this phone and sent after you sign in.')
  cleanup()
  answers['POST /api/notes'] = { status: 201, body: { ...recipe, title: 'Ramen' } }
  answers['GET /api/me'] = { status: 200, body: { id: 2, name: 'Robin' } }
  render(<App />)
  await openJar('Books').catch(() => {})
  expect(screen.queryByText('Ramen')).toBeNull()
  expect(sent).toHaveLength(1)
  cleanup()
  answers['GET /api/me'] = signedIn
  render(<App />)
  await vi.waitFor(() => expect(sent).toHaveLength(2))
})

test('a waiting note refused as a duplicate is shown to its author', async () => {
  await waitingRamen()
  await screen.findByRole('status')
  answers['POST /api/notes'] = duplicate
  comeOnline()
  expect((await screen.findByRole('alert')).textContent).toBe('“Ramen”: This is already in the jar, added by Robin.')
  await openJar('Cooking')
  expect((await screen.findByRole('button', { name: /Ramen/ })).textContent).toContain('Not added')
  await press(/Ramen/)
  expect(screen.getByText('This is already in the jar, added by Robin.')).toBeTruthy()
  comeOnline()
  await new Promise((resolve) => setTimeout(resolve))
  expect(sent).toHaveLength(2)
  await press('Throw away')
  expect(screen.queryByRole('button', { name: /Ramen/ })).toBeNull()
})

test.each(['signing out', 'an ended session'])('%s removes the notes and the person from the phone', async (how) => {
  render(<App />)
  await screen.findByText('2 notes')
  await vi.waitFor(() => expect(JSON.stringify({ ...localStorage })).toContain('Papiermond'))
  if (how === 'signing out') {
    await press('Account')
    await press('Sign out')
  } else {
    answers['GET /api/me'] = signedOut
    comeBack()
  }
  await screen.findByRole('link', { name: 'Sign in with Google' })
  await vi.waitFor(() => expect(JSON.stringify({ ...localStorage })).not.toMatch(/Alex|Papiermond/))
})

test('an idea being typed survives an ended session and is dropped on cancel only after asking', async () => {
  const ask = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', ask)
  render(<App />)
  await press('New idea')
  await write('Idea', 'Ramen')
  answers['GET /api/me'] = signedOut
  comeOnline()
  await screen.findByRole('link', { name: 'Sign in with Google' })
  cleanup()
  answers['GET /api/me'] = signedIn
  render(<App />)
  await press('New idea')
  await press(/Cancel/)
  expect(screen.getByLabelText<HTMLTextAreaElement>('Idea').value).toBe('Ramen')
  await press(/Cancel/)
  await press('New idea')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Idea').value).toBe('')
  await press(/Cancel/)
  expect(ask).toHaveBeenCalledTimes(2)
})

const editLighthouse = async () => {
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  await press('Edit')
}
const title = () => screen.getByLabelText<HTMLTextAreaElement>('Idea').value
const editRequest = `PATCH /api/notes/${lighthouse.id}`

test.each(['while saving', 'on returning to the app'])('an edit survives a session that ended %s and is gone once saved', async (when) => {
  await editLighthouse()
  expect(screen.queryByText('Your unsaved changes are back.')).toBeNull()
  await write('Idea', 'Leuchtfeuer')
  if (when === 'while saving') {
    answers[editRequest] = signedOut
    await press('Save')
  } else {
    answers['GET /api/me'] = signedOut
    comeBack()
  }
  await screen.findByRole('link', { name: 'Sign in with Google' })
  cleanup()
  answers['GET /api/me'] = signedIn
  answers[editRequest] = { status: 200, body: { ...lighthouse, title: 'Leuchtfeuer' } }
  await editLighthouse()
  expect(title()).toBe('Leuchtfeuer')
  expect(screen.getByText('Your unsaved changes are back.')).toBeTruthy()
  await press('Save')
  await press('Edit')
  expect(sent.at(-1)).toEqual({ request: editRequest, content: { title: 'Leuchtfeuer' } })
  expect(screen.queryByText('Your unsaved changes are back.')).toBeNull()
})

test('cancelling an edit asks before dropping it, the back gesture keeps it', async () => {
  const ask = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', ask)
  await editLighthouse()
  await write('Idea', 'Leuchtfeuer')
  history.back()
  await press('Edit')
  expect(ask).not.toHaveBeenCalled()
  expect(title()).toBe('Leuchtfeuer')
  await press('Cancel')
  expect(title()).toBe('Leuchtfeuer')
  await press('Cancel')
  await press('Edit')
  expect(title()).toBe('Der Leuchtturm')
  await press('Cancel')
  expect(ask).toHaveBeenCalledTimes(2)
})

test('an unsaved comment comes back', async () => {
  holds({ ...doneMoon, comment: 'Wunderbar' })
  render(<App />)
  await press('See all notes')
  await press('Memories')
  await press(/Papiermond/)
  await press('Edit comment')
  await write('Comment', 'Wunderbar und lang')
  history.back()
  await press('Edit comment')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Comment').value).toBe('Wunderbar und lang')
})

test('a removed place stays removed in an edit that comes back', async () => {
  holds(trip)
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  await press('Edit')
  await press('Remove the place')
  history.back()
  await press('Edit')
  await screen.findByText('Your unsaved changes are back.')
  expect(screen.getByRole('button', { name: 'Add a place' })).toBeTruthy()
})

test.each(['signing out', 'another person signing in', 'the note being gone'])('an unsaved edit does not outlive %s', async (how) => {
  render(<App />)
  await screen.findByText('2 notes')
  const form = `edit ${lighthouse.id}`
  keepChange(form, { title: 'Leuchtfeuer' })
  if (how === 'signing out') {
    await press('Account')
    await press('Sign out')
  } else {
    if (how === 'the note being gone') holds(moon)
    else answers['GET /api/me'] = { status: 200, body: { id: 2, name: 'Robin' } }
    comeBack()
  }
  await vi.waitFor(() => expect(changeOf(form)).toEqual({}))
})

test('an unsaved route too large for the phone is left out, the rest is kept', () => {
  const setItem = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (value.includes('route')) throw new DOMException('full', 'QuotaExceededError')
    setItem.call(this, key, value)
  })
  const change: NoteChange = { title: 'Seerunde', route: [[[12, 46]]] }
  keepChange('edit tour', change)
  expect(changeOf('edit tour')).toEqual({ title: 'Seerunde' })
})

test('a waiting note is sent again after a while, and one that keeps failing does not hold back others', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  answers['POST /api/notes'] = { status: 500 }
  render(<App />)
  for (const idea of ['Ramen', 'Curry']) {
    await press('New idea')
    await saveIn(/^Cooking/, idea)
    await screen.findByRole('status')
  }
  sent = []
  await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS)
  await vi.waitFor(() => expect(sent.map(({ content }) => content.title)).toEqual(['Ramen', 'Curry']))
})

test('an open app picks up new notes and shares by itself and stays quiet while that fails', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  holds(lighthouse)
  render(<App />)
  await press('See all notes')
  expect(listed()).toEqual(['Der Leuchtturm'])
  answers['GET /api/notes'] = { status: 500 }
  await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS)
  expect(listed()).toEqual(['Der Leuchtturm'])
  expect(screen.queryByRole('alert')).toBeNull()
  holds(lighthouse, moon)
  await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS)
  await vi.waitFor(() => expect(listed()).toEqual(['Der Leuchtturm', 'Papiermond']))
  answers['GET /api/shares'] = { status: 200, body: [waitingShare] }
  await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS)
  await press('To the jar')
  expect(await screen.findByRole('button', { name: /waiting/ })).toBeTruthy()
})

test('a waiting note thrown away while another is being sent is not sent', async () => {
  answers['POST /api/notes'] = 'offline'
  render(<App />)
  for (const idea of ['Ramen', 'Curry']) {
    await press('New idea')
    await saveIn('Cooking', idea)
    await screen.findByRole('status')
  }
  sent = []
  answers['POST /api/notes'] = { status: 201, body: { ...recipe, title: 'Ramen' } }
  const release = hold('POST /api/notes')
  comeOnline()
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  await openJar('Cooking')
  await press(/Curry/)
  await press('Throw away')
  release()
  await vi.waitFor(() => expect(screen.queryByText('Waiting to be sent')).toBeNull())
  expect(sent.map(({ content }) => content.title)).toEqual(['Ramen'])
})

test('the notes of a jar can be searched by title, text and author', async () => {
  render(<App />)
  await press('See all notes')
  const titles = listed
  expect(titles()).toEqual(['Der Leuchtturm', 'Papiermond'])
  for (const [wanted, found] of [['LEUCHT', 'Der Leuchtturm'], ['popcorn', 'Der Leuchtturm'], [' robin ', 'Papiermond']]) {
    await write('Search', wanted)
    await vi.waitFor(() => expect(titles()).toEqual([found]))
  }
  await write('Search', 'xyz')
  await vi.waitFor(() => expect(titles()).toEqual([]))
  expect(screen.getByText('No note found')).toBeTruthy()
})

test('an open note shows everything and its link opens on the phone', async () => {
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  expect(screen.getByRole('heading', { name: 'Der Leuchtturm' })).toBeTruthy()
  expect(screen.getByText(/Mit Untertiteln/).textContent).toBe(lighthouse.text)
  expect(screen.getByText(/Alex, October 5, 2026/)).toBeTruthy()
  const link = screen.getByRole('link', { name: 'example.com' })
  expect(link.getAttribute('href')).toBe(lighthouse.link)
  expect(link.getAttribute('rel')).toBe('noreferrer')
})

test('a shared reel is offered by the name of its app instead of its address', async () => {
  holds({ ...lighthouse, link: 'https://www.instagram.com/reel/abc/' })
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  expect(screen.getByRole('link', { name: 'Open on Instagram' }).getAttribute('href')).toBe('https://www.instagram.com/reel/abc/')
})

test.each(['javascript:alert(1)', 'data:text/html,x', 'just words'])('%s is shown as text and not as a link', async (link) => {
  holds({ ...lighthouse, link })
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  expect(screen.getByText(link)).toBeTruthy()
  expect(screen.queryByRole('link')).toBeNull()
})

test('editing sends only what changed and shows the result', async () => {
  const request = `PATCH /api/notes/${moon.id}`
  answers[request] = { status: 200, body: { ...moon, text: 'Im Freien', link: 'https://example.com/mond' } }
  render(<App />)
  await press('See all notes')
  await press(/Papiermond/)
  await press('Edit')
  await write('Details', 'Im Freien')
  await write('Link', 'https://example.com/mond')
  await press('Save')
  expect(await screen.findByText('Im Freien')).toBeTruthy()
  expect(sent).toEqual([{ request, content: { text: 'Im Freien', link: 'https://example.com/mond' } }])
})

test('a note Crinkle filled in shows its original text and is checked off', async () => {
  const request = `PATCH /api/notes/${moon.id}`
  const filled = { ...moon, unchecked: true, original: 'Ein Film über den Mond' }
  answers['GET /api/notes'] = { status: 200, body: [filled] }
  answers[request] = { status: 200, body: { ...filled, unchecked: false } }
  render(<App />)
  await press('See all notes')
  await press(/Papiermond.*Please check/)
  expect(screen.getByText('Ein Film über den Mond')).toBeTruthy()
  await press('Looks right')
  await vi.waitFor(() => expect(screen.queryByText('Please check')).toBeNull())
  expect(screen.getByText('Ein Film über den Mond')).toBeTruthy()
  expect(sent).toEqual([{ request, content: {} }])
})

test('the question to check a note stands before its text', async () => {
  holds({ ...lighthouse, unchecked: true })
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  expect(screen.getByRole('region', { name: 'Please check' }).previousElementSibling).toBe(screen.getByRole('heading', { name: 'Der Leuchtturm' }))
})

test('a filled in note speaks the language of the phone and an edit counts for both', async () => {
  const request = `PATCH /api/notes/${moon.id}`
  const versions = { de: { title: 'Mond', text: 'Heller Mond' }, en: { title: 'Moon', text: 'Bright moon' } }
  answers['GET /api/notes'] = { status: 200, body: [{ ...moon, ...versions.de, versions }] }
  answers[request] = { status: 200, body: { ...moon, title: 'Moon', text: 'Full moon', versions: null } }
  render(<App />)
  await press('See all notes')
  await press(/^Moon/)
  expect(screen.getByText('Bright moon')).toBeTruthy()
  await press('Edit')
  await write('Details', 'Full moon')
  await press('Save')
  expect(await screen.findByText('Full moon')).toBeTruthy()
  expect(sent).toEqual([{ request, content: { title: 'Moon', text: 'Full moon' } }])
})

const versionsOf = (title: string) => ({ de: { title, text: '' }, en: { title, text: '' } })
const waitingShare = {
  id: 7,
  author: 'Robin',
  createdAt: '2026-12-27T18:30:00Z',
  text: 'Two films for a rainy day',
  link: 'https://example.com/films',
  reading: false,
  screenshots: [3],
  ideas: [
    { jar: 'movies', versions: versionsOf('Night Train') },
    { jar: 'unsure', versions: versionsOf('The Lantern') },
  ],
}
const pick = (label: string, jar: string) => fireEvent.click(within(screen.getByRole('group', { name: label })).getByRole('button', { name: jar }))

test('the sharing page makes a key once and offers the shortcut', async () => {
  answers['GET /api/me'] = { status: 200, body: { id: 1, name: 'Alex', shortcut: 'https://shortcut.example/crinkle', hasKey: false } }
  answers['POST /api/share-key'] = { status: 201, body: { key: 'LANTERNKEY' } }
  render(<App />)
  await press('Account')
  await press('Share to Crinkle')
  await press('Create your key')
  const copied = vi.fn(async () => {})
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: copied } }))
  expect((await screen.findByRole('button', { name: 'Copy your key' })).textContent).toContain('LANT••••••••')
  await press('Copy your key')
  expect(copied).toHaveBeenCalledWith('LANTERNKEY')
  expect((await screen.findByRole('status')).textContent).toBe('Copied')
  expect(screen.queryByRole('button', { name: 'Create your key' })).toBeNull()
  expect(screen.getByRole('link', { name: /Crinkle/ }).getAttribute('href')).toBe('https://shortcut.example/crinkle')
})

test('a working key is replaced only after asking and shown when copying fails', async () => {
  answers['GET /api/me'] = { status: 200, body: { id: 1, name: 'Alex', shortcut: 'https://shortcut.example/crinkle', hasKey: true } }
  answers['POST /api/share-key'] = { status: 201, body: { key: 'LANTERNKEY' } }
  const ask = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', ask)
  document.execCommand = () => false
  render(<App />)
  await press('Account')
  await press('Share to Crinkle')
  await press('Create your key')
  await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
  expect(fetch).not.toHaveBeenCalledWith('/api/share-key', expect.anything())
  await press('Create your key')
  await press('Copy your key')
  expect((await screen.findByRole('alert')).textContent).toContain('LANTERNKEY')
})

test('the pile shows only while something waits and files the picked ideas', async () => {
  const request = 'POST /api/shares/7/notes'
  answers['GET /api/shares'] = { status: 200, body: [waitingShare] }
  answers[request] = { status: 201, body: [{ ...moon, title: 'Night Train' }] }
  render(<App />)
  await press('1 thing is waiting for you')
  await press(/Night Train, The Lantern.*2 ideas found/)
  await press('Original text')
  expect(screen.getByText('Two films for a rainy day')).toBeTruthy()
  await press('Put 2 notes in their jars')
  expect(screen.getByRole('alert').textContent).toBe('Pick a jar')
  expect(screen.getByRole('group', { name: 'Jar for “The Lantern”' }).contains(document.activeElement)).toBe(true)
  expect(sent).toEqual([])
  pick('Jar for “The Lantern”', 'Books')
  await press('Put 2 notes in their jars')
  expect(sent).toEqual([{ request, content: [{ jar: 'movies', idea: 0 }, { jar: 'books', idea: 1 }] }])
  sent = []
  answers['GET /api/shares'] = { status: 200, body: [] }
  await screen.findByRole('button', { name: 'Account' })
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: /waiting for you/ })).toBeNull())
})

test('a known jar folds to one button that opens the others', async () => {
  const request = 'POST /api/shares/7/notes'
  answers['GET /api/shares'] = { status: 200, body: [{ ...waitingShare, ideas: waitingShare.ideas.slice(0, 1) }] }
  answers[request] = { status: 201, body: [moon] }
  render(<App />)
  await press('1 thing is waiting for you')
  await press(/Night Train/)
  const jars = () => within(screen.getByRole('group', { name: 'Jar for “Night Train”' })).getAllByRole('button')
  expect(jars().map(({ textContent }) => textContent)).toEqual(['Movies & series'])
  pick('Jar for “Night Train”', 'Movies & series')
  expect(jars()).toHaveLength(7)
  pick('Jar for “Night Train”', 'Books')
  expect(jars().map(({ textContent }) => textContent)).toEqual(['Books'])
  await press('Put it in the jar')
  expect(sent).toEqual([{ request, content: [{ jar: 'books', idea: 0 }] }])
})

test('with every idea unticked the main button asks for one', async () => {
  answers['GET /api/shares'] = { status: 200, body: [waitingShare] }
  render(<App />)
  await press('1 thing is waiting for you')
  await press(/Night Train/)
  fireEvent.click(screen.getByLabelText('Night Train'))
  fireEvent.click(screen.getByLabelText('The Lantern'))
  await press('Put it in the jar')
  expect(screen.getByRole('alert').textContent).toBe('Pick at least one idea')
  expect(sent).toEqual([])
})

test('an unticked idea stays out and a clash names the note', async () => {
  const request = 'POST /api/shares/7/notes'
  answers['GET /api/shares'] = { status: 200, body: [waitingShare] }
  answers[request] = { status: 409, body: { error: 'duplicate', author: 'Alex', title: 'Night Train' } }
  render(<App />)
  await press('1 thing is waiting for you')
  await press(/Night Train/)
  fireEvent.click(screen.getByLabelText('The Lantern'))
  await press('Put it in the jar')
  expect(await screen.findByText('“Night Train”: This is already in the jar, added by Alex.')).toBeTruthy()
  expect(sent).toEqual([{ request, content: [{ jar: 'movies', idea: 0 }] }])
})

test.each([
  ['Crinkle filled in', { versions: versionsOf('Night Train') }, /will be replaced/],
  ['someone wrote', {}, /added below your text/],
])('a share completes a known note that %s', async (_name, from, hint) => {
  const request = 'POST /api/shares/7/notes'
  answers['GET /api/shares'] = { status: 200, body: [{ ...waitingShare, ideas: waitingShare.ideas.slice(0, 1) }] }
  answers['GET /api/notes'] = { status: 200, body: [{ ...moon, title: 'night train', ...from }] }
  answers[request] = { status: 201, body: [{ ...moon, title: 'Night Train' }] }
  render(<App />)
  await press('1 thing is waiting for you')
  await press(/Night Train/)
  expect(screen.getByText(hint)).toBeTruthy()
  await press('Update the note')
  expect(sent).toEqual([{ request, content: [{ jar: 'movies', idea: 0, update: true }] }])
})

test('a share without an idea takes a title, more text or a no', async () => {
  answers['GET /api/shares'] = { status: 200, body: [{ ...waitingShare, text: '', ideas: [], link: 'https://www.instagram.com/reel/a/' }] }
  answers['POST /api/shares/7/notes'] = { status: 201, body: [moon] }
  answers['POST /api/shares/7/text'] = { status: 204 }
  answers['DELETE /api/shares/7'] = { status: 204 }
  vi.stubGlobal('confirm', () => true)
  render(<App />)
  await press('1 thing is waiting for you')
  await press(/Instagram reel.*No idea recognised/)
  await press('Tell Crinkle more')
  await write('More text, such as the caption', 'Lampion festival')
  await press('Read it again')
  await write('Idea', 'Lampion')
  pick('Jar', 'Eating out')
  await press('Put it in the jar')
  await press('1 thing is waiting for you')
  await press(/Instagram reel/)
  await press('Discard')
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/shares/7', expect.objectContaining({ method: 'DELETE' })))
  expect(sent).toEqual([
    { request: 'POST /api/shares/7/text', content: { text: 'Lampion festival' } },
    { request: 'POST /api/shares/7/notes', content: [{ jar: 'food', title: 'Lampion' }] },
  ])
})

test.each([
  ['a typed title and its jar', 'Lampion', { title: 'Lampion' }],
  ['a jar picked without a title', undefined, { idea: 0 }],
])('finishing the reading of a share keeps %s', async (_name, title, kept) => {
  const request = 'POST /api/shares/7/notes'
  answers['GET /api/shares'] = { status: 200, body: [{ ...waitingShare, reading: true, ideas: [] }] }
  answers[request] = { status: 201, body: [moon] }
  render(<App />)
  await press('1 thing is waiting for you')
  await press(/Two films for a rainy day/)
  if (title) await write('Idea', title)
  pick('Jar', 'Eating out')
  answers['GET /api/shares'] = { status: 200, body: [{ ...waitingShare, ideas: waitingShare.ideas.slice(0, 1) }] }
  comeBack()
  await screen.findByText('Night Train')
  await press('Put it in the jar')
  expect(sent).toEqual([{ request, content: [{ jar: 'food', ...kept }] }])
})

test('adding a screenshot to a share looks busy until it is there', async () => {
  const request = 'POST /api/shares/7/screenshots'
  answers['GET /api/shares'] = { status: 200, body: [waitingShare] }
  answers[request] = { status: 204 }
  const release = hold(request)
  render(<App />)
  await press('1 thing is waiting for you')
  await press(/Night Train/)
  await press('Tell Crinkle more')
  const picker = screen.getByLabelText('Add a screenshot')
  fireEvent.click(picker)
  fireEvent.change(picker, { target: { files: [new File(['x'], 'reel.png', { type: 'image/png' })] } })
  const control = picker.closest('label')!
  await vi.waitFor(() => expect(control.getAttribute('aria-busy')).toBe('true'))
  release()
  await vi.waitFor(() => expect(control.getAttribute('aria-busy')).toBeNull())
})

test('a note moves to another jar and asks before it loses its place', async () => {
  const request = `PATCH /api/notes/${moon.id}`
  const placed = { ...moon, jar: 'food', place: { name: 'Hafen', latitude: 1, longitude: 2 } }
  answers['GET /api/notes'] = { status: 200, body: [placed] }
  answers[request] = { status: 200, body: { ...placed, jar: 'cooking', place: null } }
  const ask = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', ask)
  render(<App />)
  await press('Eating out')
  await press('See all notes')
  await press(/Papiermond/)
  await press('Edit')
  pick('Jar', 'Cooking')
  await press('Save')
  expect(sent).toEqual([])
  await press('Save')
  await press('Cooking')
  expect(sent).toEqual([{ request, content: { jar: 'cooking' } }])
})

test('editing into another note keeps the form and names who added it', async () => {
  answers[`PATCH /api/notes/${lighthouse.id}`] = duplicate
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  await press('Edit')
  await write('Idea', 'papiermond')
  await press('Save')
  expect((await screen.findByRole('alert')).textContent).toBe('This is already in the jar, added by Robin.')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Idea').value).toBe('papiermond')
})

test('an empty jar invites adding the first note', async () => {
  holds()
  render(<App />)
  await press('Write the first note')
  await press(/Cancel/)
  expect(screen.getByText('Nothing in here yet.')).toBeTruthy()
  await press('Write the first note')
  expect(await screen.findByLabelText('Idea')).toBeTruthy()
})

test('returning to the app shows what the other person added', async () => {
  holds(lighthouse)
  render(<App />)
  await screen.findByText('1 note')
  holds(lighthouse, moon)
  comeBack()
  expect(await screen.findByText('2 notes')).toBeTruthy()
})

test('returning without a connection keeps what is being written', async () => {
  render(<App />)
  await press('New idea')
  await write('Idea', 'Nachtzug')
  answers['GET /api/me'] = 'offline'
  comeBack()
  await new Promise((resolve) => setTimeout(resolve))
  expect(screen.getByLabelText<HTMLTextAreaElement>('Idea').value).toBe('Nachtzug')
})

test('the shelf and the jar speak German', async () => {
  speak('de-DE')
  render(<App />)
  expect(await screen.findByText('2 Zettel')).toBeTruthy()
  await press('Alle Zettel ansehen')
  expect(screen.getByLabelText('Suchen')).toBeTruthy()
  expect(screen.getByRole('button', { name: /Der Leuchtturm.*Oktober 2026/ })).toBeTruthy()
})

test('nothing can be typed or tapped while a note is being saved', async () => {
  answers['POST /api/notes'] = duplicate
  const release = hold('POST /api/notes')
  render(<App />)
  await press('New idea')
  await write('Idea', 'Nachtzug')
  await saveAsMovie()
  const inert = () => screen.getByLabelText('Idea').closest('[inert]')
  expect(inert()).not.toBeNull()
  release()
  await screen.findByRole('alert')
  expect(inert()).toBeNull()
})

test('a list requested before saving does not hide the saved note', async () => {
  const saved = { ...moon, id: 'new', title: 'Nachtzug' }
  answers['POST /api/notes'] = { status: 201, body: saved }
  render(<App />)
  await press('New idea')
  await write('Idea', 'Nachtzug')
  const release = hold('GET /api/notes')
  comeBack()
  await saveAsMovie()
  await screen.findByText('3 notes')
  holds(saved, lighthouse, moon)
  release()
  await new Promise((resolve) => setTimeout(resolve))
  expect(screen.getByText('3 notes')).toBeTruthy()
})

test('a link without https can be opened too', async () => {
  holds({ ...lighthouse, link: 'www.example.com/leuchtturm' })
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  const link = screen.getByRole('link', { name: 'example.com' })
  expect(link.getAttribute('href')).toBe('https://www.example.com/leuchtturm')
})

test('a new note is visible even after a search', async () => {
  answers['POST /api/notes'] = { status: 201, body: { ...moon, id: 'new', title: 'Nachtzug' } }
  render(<App />)
  await press('See all notes')
  await write('Search', 'xyz')
  await press('New idea')
  await write('Idea', 'Nachtzug')
  await press('Save as typed')
  expect(await screen.findByRole('button', { name: /Nachtzug/ })).toBeTruthy()
})

test('the button opens a random note and shows who wrote it and when', async () => {
  answers[drawMovies] = { status: 200, body: openMoon }
  render(<App />)
  await screen.findByText('2 notes')
  holds(lighthouse, openMoon)
  await press('Draw a note')
  expect(await screen.findByRole('heading', { name: 'Papiermond' })).toBeTruthy()
  expect(screen.getByText(/Robin, October 5, 2026/)).toBeTruthy()
  await press(/Shelf/)
  expect(screen.getByText('1 note')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Draw a note' })).toBeNull()
})

test('an open note is there for both people and blocks another draw', async () => {
  holds(lighthouse, openMoon)
  render(<App />)
  await press('To the open note')
  expect(screen.getByRole('heading', { name: 'Papiermond' })).toBeTruthy()
})

test.each([
  ['Throw away', 'binned', 'Thrown away.', '1 note', binnedMoon],
  ['Back in the jar', 'jar', 'It is back in the jar.', '2 notes', moon],
])('an open note can be settled with %s', async (label, state, message, left, settled) => {
  holds(lighthouse, openMoon)
  answers[settleMoon] = { status: 200, body: settled }
  render(<App />)
  await press('To the open note')
  await press(label)
  expect((await screen.findByRole('status')).textContent).toBe(message)
  expect(sent).toEqual([{ request: settleMoon, content: { from: 'open', state } }])
  expect(screen.getByText(left)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Draw a note' })).toBeTruthy()
})

test('a note the other person settled first is explained and shown as it is now', async () => {
  holds(lighthouse, openMoon)
  answers[settleMoon] = { status: 409, body: { error: 'already settled' } }
  render(<App />)
  await press('To the open note')
  holds(lighthouse, binnedMoon)
  await press('Done')
  expect((await screen.findByRole('alert')).textContent).toBe('This has changed in the meantime.')
  expect(await screen.findByText('Thrown away on November 20, 2026')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
})

test('drawing without a connection explains that it needs one', async () => {
  answers[drawMovies] = 'offline'
  render(<App />)
  await press('Draw a note')
  expect((await screen.findByRole('alert')).textContent).toBe('Drawing needs a connection. Please try again.')
  answers[drawMovies] = { status: 200, body: openMoon }
  holds(lighthouse, openMoon)
  await press('Draw a note')
  expect(await screen.findByRole('heading', { name: 'Papiermond' })).toBeTruthy()
})

test('drawing from an empty jar is not offered', async () => {
  holds()
  render(<App />)
  await screen.findAllByRole('button', { name: 'Write the first note' })
  expect(screen.queryByRole('button', { name: 'Draw a note' })).toBeNull()
})

test('news from the other person does not interrupt a draw', async () => {
  answers[drawMovies] = { status: 200, body: openMoon }
  const release = hold(drawMovies)
  render(<App />)
  await press('Draw a note')
  holds(lighthouse, moon, { ...moon, id: 'other', title: 'Nachtzug' })
  comeBack()
  await new Promise((resolve) => setTimeout(resolve))
  holds(lighthouse, openMoon, { ...moon, id: 'other', title: 'Nachtzug' })
  release()
  expect(await screen.findByRole('heading', { name: 'Papiermond' })).toBeTruthy()
  await press(/Shelf/)
  expect(await screen.findByText('2 notes')).toBeTruthy()
})

test('a note drawn while leaving the shelf is shown as the open note', async () => {
  answers[drawMovies] = { status: 200, body: openMoon }
  const release = hold(drawMovies)
  render(<App />)
  await press('Draw a note')
  await press('See all notes')
  holds(lighthouse, openMoon)
  release()
  await press(/To the jar/)
  expect(await screen.findByRole('button', { name: 'To the open note' })).toBeTruthy()
})

test('an opened note receives the focus so that it is read out', async () => {
  holds(lighthouse, openMoon)
  render(<App />)
  await press('To the open note')
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Papiermond' }))
})

test('a new page takes the focus to its heading and names the document after it', async () => {
  render(<App />)
  await press('Account')
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Hello, Alex' }))
  expect(document.title).toBe('Hello, Alex · Crinkle')
  await press('Shelf')
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Crinkle' }))
  expect(document.title).toBe('Crinkle')
})

test('the page for a new idea has a heading and leaves the focus in its field', async () => {
  render(<App />)
  await press('New idea')
  expect(screen.getByRole('heading', { name: 'New idea' })).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByLabelText('Idea'))
})

test('only the name of the jar in front is a stop for the keyboard', async () => {
  render(<App />)
  const names = await screen.findByRole('group', { name: 'Jars' })
  expect(within(names).getAllByRole('button').filter(({ tabIndex }) => tabIndex === 0).map(({ textContent }) => textContent)).toEqual(['Movies & series'])
})

test('the back gesture goes back one screen at a time', async () => {
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  await press('Edit')
  await press(/Cancel/)
  expect(screen.getByRole('heading', { name: 'Der Leuchtturm' })).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 50))
  history.back()
  expect(await screen.findByLabelText('Search')).toBeTruthy()
  history.back()
  expect(await screen.findByRole('group', { name: 'Jars' })).toBeTruthy()
})

test('a swipe back shows the earlier page before the browser reports it', async () => {
  const browser = Object.assign(new EventTarget(), { currentEntry: { index: 1 } })
  vi.stubGlobal('navigation', browser)
  try {
    render(<App />)
    await press('Account')
    act(() => void browser.dispatchEvent(Object.assign(new Event('navigate'), { navigationType: 'traverse', destination: { index: 0 } })))
    expect(screen.getByRole('group', { name: 'Jars' })).toBeTruthy()
    history.back()
    await press('Account')
    await press(/Shelf/)
    expect(await screen.findByRole('group', { name: 'Jars' })).toBeTruthy()
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a double tap during a page transition counts as one step', async () => {
  vi.stubGlobal('matchMedia', () => ({ addEventListener() {}, matches: false }))
  document.startViewTransition = vi.fn()
  slideLater.mockImplementation((change: () => void) => setTimeout(() => act(change)))
  try {
    render(<App />)
    const account = await screen.findByRole('button', { name: 'Account' })
    account.click()
    account.click()
    await press('About Crinkle')
    await press(/Account/)
    await press(/Shelf/)
    expect(await screen.findByRole('group', { name: 'Jars' })).toBeTruthy()
  } finally {
    Reflect.deleteProperty(document, 'startViewTransition')
    vi.unstubAllGlobals()
  }
})

test.each([
  ['the open note', openMoon, ['To the open note']],
  ['the list', moon, ['See all notes', /Papiermond/]],
])('marking as done from %s shows the memory and asks for a comment', async (_, note, path) => {
  holds(lighthouse, note)
  answers[settleMoon] = { status: 200, body: doneMoon }
  answers[`PATCH /api/notes/${moon.id}`] = { status: 200, body: { ...doneMoon, comment: 'Wunderbar' } }
  render(<App />)
  for (const step of path) await press(step)
  await press('Done')
  expect(await screen.findByText('Done on November 20, 2026')).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe('Done!')
  await press('Add a comment')
  await write('Comment', 'Wunderbar')
  await press('Save')
  expect(await screen.findByText('Wunderbar')).toBeTruthy()
  expect(sent.map(({ content }) => content)).toEqual([{ from: note.state, state: 'done' }, { comment: 'Wunderbar' }])
})

test('a comment can be changed later and stays in the form when saving fails', async () => {
  holds({ ...doneMoon, comment: 'Wunderbar' })
  render(<App />)
  await press('See all notes')
  await press('Memories')
  await press(/Papiermond/)
  await press('Edit comment')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Comment').value).toBe('Wunderbar')
  await write('Comment', 'Zu lang')
  await press('Save')
  await screen.findByRole('alert')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Comment').value).toBe('Zu lang')
})

test('a fresh copy goes into the jar and the memory stays', async () => {
  const memory = { ...doneMoon, text: 'Im Freien', link: 'https://example.com/mond' }
  holds(memory)
  answers['POST /api/notes'] = 'offline'
  render(<App />)
  await press('See all notes')
  await press('Memories')
  await press(/Papiermond/)
  await press('Again sometime?')
  await screen.findByRole('status')
  answers['POST /api/notes'] = { status: 201, body: { ...memory, id: 'new', state: 'jar', settledAt: null } }
  comeOnline()
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(listed()).toEqual(['Papiermond'])
  const [first, second] = sent.map(({ content }) => content)
  expect(second).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), jar: 'movies', title: 'Papiermond', text: 'Im Freien', link: 'https://example.com/mond', createdAt: expect.any(String) })
  expect(second.id).toBe(first.id)
  expect(second.id).not.toBe(moon.id)
  await press(/Movies & series/)
  expect(listed()).toEqual(['Papiermond'])
})

test('memories are listed by the day they were done, newest first', async () => {
  const older = { ...doneMoon, id: 'older', title: 'Nachtzug', settledAt: '2026-11-20T09:00:00+01:00' }
  const newer = { ...doneMoon, id: 'newer', title: 'Inselärztin', settledAt: '2026-11-20T08:30:00Z' }
  holds(lighthouse, binnedMoon, older, newer)
  render(<App />)
  await screen.findByText('1 note')
  await press('See all notes')
  expect(listed()).toEqual(['Der Leuchtturm'])
  await press('Memories')
  expect(listed()).toEqual(['Inselärztin', 'Nachtzug'])
})

test('a saved note and a memory lie on coloured paper, a note in the bin does not', async () => {
  holds(lighthouse, { ...doneMoon, id: 'memory' }, binnedMoon)
  const page = () => document.querySelector('main')!.classList
  render(<App />)
  await press('See all notes')
  await press(/Leuchtturm/)
  expect(page().contains('saved') && page().contains('sheet')).toBe(true)
  await press(/Movies & series/)
  await press('Memories')
  await press(/Papiermond/)
  expect(page().contains('saved') && page().contains('sheet')).toBe(true)
  await press('Memories')
  await press(/Movies & series/)
  await press('Bin')
  await press(/Papiermond/)
  expect(page().contains('sheet')).toBe(false)
})

test('a note thrown away from the list can be recovered from the bin', async () => {
  answers[settleMoon] = { status: 200, body: binnedMoon }
  render(<App />)
  await press('See all notes')
  await press(/Papiermond/)
  await press('Throw away')
  expect((await screen.findByRole('status')).textContent).toBe('Thrown away.')
  expect(listed()).toEqual(['Der Leuchtturm'])
  await press('Bin')
  expect(screen.getByText('Notes are deleted for good after 30 days.')).toBeTruthy()
  await press(/Papiermond/)
  answers[settleMoon] = { status: 200, body: moon }
  await press('Back in the jar')
  expect((await screen.findByRole('status')).textContent).toBe('It is back in the jar.')
  expect(screen.getByText('The bin is empty.')).toBeTruthy()
  await press(/Movies & series/)
  expect(listed()).toEqual(['Der Leuchtturm', 'Papiermond'])
})

const swiped = async (note: string, action: string) => {
  const row = (await screen.findByText(note, { selector: 'li b' })).closest('li')!
  fireEvent.click(within(row).getByRole('button', { name: action, hidden: true }))
}

test.each([
  ['Done', { from: 'jar', state: 'done' }, doneMoon, 'Memories'],
  ['Throw away', { from: 'jar', state: 'binned' }, binnedMoon, 'Bin'],
])('swiping a note to "%s" settles it without opening it', async (action, content, settled, list) => {
  answers[settleMoon] = { status: 200, body: settled }
  render(<App />)
  await press('See all notes')
  await swiped('Papiermond', action)
  await vi.waitFor(() => expect(listed()).toEqual(['Der Leuchtturm']))
  expect(sent).toEqual([{ request: settleMoon, content }])
  await press(list)
  expect(listed()).toEqual(['Papiermond'])
})

test.each([
  ['Done', doneMoon],
  ['Throw away', binnedMoon],
])('"%s" can be undone and puts the note back in the jar', async (action, settled) => {
  answers[settleMoon] = { status: 200, body: settled }
  render(<App />)
  await press('See all notes')
  await swiped('Papiermond', action)
  await screen.findByRole('button', { name: 'Undo' })
  answers[settleMoon] = { status: 200, body: moon }
  await press('Undo')
  expect(await screen.findByText('It is back in the jar.')).toBeTruthy()
  expect(listed()).toEqual(['Der Leuchtturm', 'Papiermond'])
  expect(sent[1]).toEqual({ request: settleMoon, content: { from: settled.state, state: 'jar' } })
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
})

test.each([
  ['goes away after a while', false],
  ['stays while it has the focus', true],
])('the offer to undo %s', async (_, focused) => {
  answers[settleMoon] = { status: 200, body: doneMoon }
  render(<App />)
  await press('See all notes')
  await press(/Papiermond/)
  const timers = vi.spyOn(globalThis, 'setTimeout')
  await press('Done')
  const undo = await screen.findByRole('button', { name: 'Undo' })
  if (focused) undo.focus()
  act(() => timers.mock.calls.find(([, after]) => after === UNDO_MS)![0]())
  expect(undo.isConnected).toBe(focused)
})

test.each(['swiping it', 'its page'])('a memory goes back in the jar by %s, without its comment', async (way) => {
  holds({ ...doneMoon, comment: 'Wunderbar' })
  answers[settleMoon] = { status: 200, body: { ...moon, comment: 'Wunderbar' } }
  render(<App />)
  await press('See all notes')
  await press('Memories')
  if (way === 'swiping it') await swiped('Papiermond', 'Not done after all')
  else {
    await press(/Papiermond/)
    await press('Not done after all')
  }
  expect(await screen.findByText('No memories yet.')).toBeTruthy()
  expect(sent).toEqual([{ request: settleMoon, content: { from: 'done', state: 'jar' } }])
  await press(/Movies & series/)
  await press(/Papiermond/)
  expect(screen.queryByText('Wunderbar')).toBeNull()
})

test('a swiped note comes back when saving fails, and the last one leaves an empty jar', async () => {
  holds(moon)
  answers[settleMoon] = 'offline'
  render(<App />)
  await press('See all notes')
  await swiped('Papiermond', 'Throw away')
  await screen.findByRole('alert')
  await vi.waitFor(() => expect(document.querySelector('[data-gone]')).toBeNull())
  expect(listed()).toEqual(['Papiermond'])
  answers[settleMoon] = { status: 200, body: binnedMoon }
  await swiped('Papiermond', 'Throw away')
  expect(await screen.findByText('Nothing in here yet.')).toBeTruthy()
})

test('throwing away a note with a comment or photos asks first', async () => {
  const ask = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', ask)
  holds({ ...moon, comment: 'Wunderbar' })
  answers[settleMoon] = { status: 200, body: { ...binnedMoon, comment: 'Wunderbar' } }
  render(<App />)
  await press('See all notes')
  await swiped('Papiermond', 'Throw away')
  expect(sent).toEqual([])
  expect(listed()).toEqual(['Papiermond'])
  await swiped('Papiermond', 'Throw away')
  expect(await screen.findByText('Nothing in here yet.')).toBeTruthy()
  expect(ask).toHaveBeenCalledTimes(2)
})

test('swiping offers the pen in the jar and only the way back in the bin', async () => {
  holds(lighthouse, binnedMoon)
  answers[settleMoon] = { status: 200, body: moon }
  render(<App />)
  await press('See all notes')
  await swiped('Der Leuchtturm', 'Edit')
  expect((await screen.findByLabelText<HTMLTextAreaElement>('Idea')).value).toBe('Der Leuchtturm')
  await press('Cancel')
  await press(/Movies & series/)
  await press('Bin')
  expect(screen.queryByRole('button', { name: 'Throw away', hidden: true })).toBeNull()
  await swiped('Papiermond', 'Back in the jar')
  expect(await screen.findByText('The bin is empty.')).toBeTruthy()
})

test('the edit page lies on the paper of the note and follows the picked jar', async () => {
  holds(trip)
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  const paper = () => document.querySelector('main')!.style.getPropertyValue('--page')
  const before = paper()
  await press('Edit')
  expect(before).toBeTruthy()
  expect(paper()).toBe(before)
  pick('Jar', 'Eating out')
  expect(paper()).not.toBe(before)
})

test('a jar button that stays does not animate again when the front jar changes', async () => {
  holds(lighthouse, recipe)
  render(<App />)
  await screen.findByText('1 note')
  await press('Cooking')
  expect(screen.getByRole('button', { name: 'Draw a note' }).closest('.bar')!.classList.contains('swiped')).toBe(false)
  await press('Books')
  expect((await screen.findByRole('button', { name: 'Write the first note' })).closest('.bar')!.classList.contains('swiped')).toBe(true)
})

test('a share is discarded from the list only after asking', async () => {
  answers['GET /api/shares'] = { status: 200, body: [waitingShare] }
  answers[`DELETE /api/shares/${waitingShare.id}`] = { status: 204 }
  const ask = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', ask)
  render(<App />)
  await press('1 thing is waiting for you')
  const discards = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'DELETE').length
  const discard = () => fireEvent.click(screen.getByRole('button', { name: 'Discard', hidden: true }))
  discard()
  expect([ask.mock.calls.length, discards()]).toEqual([1, 0])
  answers['GET /api/shares'] = { status: 200, body: [] }
  discard()
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Discard', hidden: true })).toBeNull())
  expect(discards()).toBe(1)
})

test('recovering a duplicate is refused and names who added it', async () => {
  holds(binnedMoon)
  answers[settleMoon] = duplicate
  render(<App />)
  await press('See all notes')
  await press('Bin')
  await press(/Papiermond/)
  await press('Back in the jar')
  expect((await screen.findByRole('alert')).textContent).toBe('This is already in the jar, added by Robin.')
  expect(screen.getByRole('heading', { name: 'Papiermond' })).toBeTruthy()
})

test('a note that was deleted for good meanwhile is explained and disappears', async () => {
  holds(lighthouse, binnedMoon)
  answers[settleMoon] = { status: 404, body: { error: 'unknown note' } }
  render(<App />)
  await press('See all notes')
  await press('Bin')
  await press(/Papiermond/)
  holds(lighthouse)
  await press('Back in the jar')
  expect((await screen.findByRole('alert')).textContent).toBe('This has changed in the meantime.')
  await vi.waitFor(() => expect(screen.queryByRole('heading', { name: 'Papiermond' })).toBeNull())
  expect(listed()).toEqual(['Der Leuchtturm'])
})

const paperMoon = { kind: 'movie', id: 11, title: 'Papiermond', originalTitle: 'Paper Moon', year: '1973', poster: '/moon.jpg', people: ['Peter Bogdanovich'] }
const nightTrain = { kind: 'tv', id: 12, title: 'Nachtzug', originalTitle: 'Nachtzug', year: '2021', poster: '', people: [] }
const matchedMoon = {
  ...moon,
  title: 'papierm',
  match: {
    kind: 'movie',
    id: 11,
    checkedAt: '2026-11-20T12:00:00Z',
    about: {
      ...paperMoon,
      runtime: 102,
      rating: 7.7,
      de: { overview: 'Ein Gauner und ein Kind.', genres: ['Komödie'], trailer: 'deutsch' },
      en: { overview: 'A con man and a child.', genres: ['Comedy'], trailer: 'english' },
      streaming: { services: [], others: [] },
    },
  },
}
const search = (query: string) => `GET /api/titles?${new URLSearchParams({ query, language: 'en' })}`

test('typing shows matches with what tells them apart, and a tap saves the right one', async () => {
  answers[search('papierm')] = { status: 200, body: [paperMoon, nightTrain] }
  answers['POST /api/notes'] = { status: 201, body: { ...matchedMoon, id: 'new' } }
  render(<App />)
  await press('See all notes')
  await press('New idea')
  await write('Idea', ' papierm')
  const match = await screen.findByRole('button', { name: /Papiermond/ })
  expect(match.textContent).toMatch(/Paper Moon.*Movie, 1973.*Peter Bogdanovich/)
  expect(match.querySelector('img')?.getAttribute('src')).toBe('https://image.tmdb.org/t/p/w185/moon.jpg')
  const series = screen.getByRole('button', { name: /Nachtzug/ })
  expect(series.textContent).toBe('NachtzugSeries, 2021')
  expect(series.querySelector('img')).toBeNull()
  fireEvent.click(match)
  expect((await screen.findByRole('status')).textContent).toBe('It is in the jar “Movies & series”.')
  expect(sent[0].content).toEqual({ id: expect.any(String), jar: 'movies', title: ' papierm', match: { kind: 'movie', id: 11 } })
})

const inBothLanguages = (note: typeof matchedMoon) => ({
  ...note,
  match: {
    ...note.match,
    about: {
      ...note.match.about,
      de: { ...note.match.about.de, title: 'Papiermond', poster: '/moon.jpg' },
      en: { ...note.match.about.en, title: 'Paper Moon (US)', poster: '/moon-en.jpg' },
    },
  },
})

test.each([
  ['en-GB', 'Paper Moon (US)', '/moon-en.jpg', 'A con man and a child.', 'See all notes', 'Search'],
  ['de-DE', 'Papiermond', '/moon.jpg', 'Ein Gauner und ein Kind.', 'Alle Zettel ansehen', 'Suchen'],
])('a film speaks the language of the phone: %s', async (language, title, poster, overview, list, searchLabel) => {
  speak(language)
  holds(inBothLanguages(matchedMoon))
  render(<App />)
  await press(list)
  for (const wanted of ['papiermond', 'paper moon (us)']) {
    await write(searchLabel, wanted)
    expect(screen.getByRole('button', { name: new RegExp(title.replace(/[()]/g, '.')) })).toBeTruthy()
  }
  await press(new RegExp(title.replace(/[()]/g, '.')))
  expect(screen.getByRole('heading', { name: title })).toBeTruthy()
  expect(screen.getByText(overview)).toBeTruthy()
  expect(document.querySelector('.facts img')?.getAttribute('src')).toContain(poster)
})

test('one search is sent once typing pauses, and an old answer never replaces a newer one', async () => {
  answers[search('papier')] = { status: 200, body: [nightTrain] }
  answers[search('papiermond')] = { status: 200, body: [paperMoon] }
  const release = hold(search('papier'))
  render(<App />)
  await press('See all notes')
  await press('New idea')
  const asked = () => vi.mocked(fetch).mock.calls.map(([path]) => String(path)).filter((path) => path.startsWith('/api/titles'))
  for (const typed of ['p', 'pa', 'papier']) await write('Idea', typed)
  await vi.waitFor(() => expect(asked()).toEqual(['/api/titles?query=papier&language=en']))
  await write('Idea', 'papiermond')
  await screen.findByRole('button', { name: /Papiermond/ })
  release()
  await new Promise((resolve) => setTimeout(resolve))
  expect(screen.queryByRole('button', { name: /Nachtzug/ })).toBeNull()
  expect(asked()).toHaveLength(2)
})

test('another search never shows the results of the last one, and a broken poster becomes a placeholder', async () => {
  answers[search('papier')] = { status: 200, body: [paperMoon] }
  answers[search('nacht')] = { status: 200, body: [nightTrain] }
  hold(search('nacht'))
  render(<App />)
  await press('New idea')
  await write('Idea', 'papier')
  const match = await screen.findByRole('button', { name: /Papiermond/ })
  fireEvent.error(match.querySelector('img')!)
  expect(match.querySelector('img')).toBeNull()
  expect(match.querySelector('.cover .icon')).toBeTruthy()
  await write('Idea', 'papierm')
  expect(screen.getByRole('button', { name: /Papiermond/ })).toBeTruthy()
  await write('Idea', 'nacht')
  expect(screen.queryByRole('button', { name: /Papiermond/ })).toBeNull()
  expect(screen.getByRole('list', { name: 'Search' }).getAttribute('aria-busy')).toBe('true')
})

test('without matches or without TMDB an idea is saved as typed', async () => {
  answers[search('Nachtzug')] = { status: 502, body: { error: 'titles unavailable' } }
  answers[search('Nachtzüge')] = { status: 200, body: [] }
  answers['POST /api/notes'] = { status: 201, body: { ...moon, id: 'new', title: 'Nachtzüge' } }
  render(<App />)
  await press('See all notes')
  await press('New idea')
  await write('Idea', 'Nachtzug')
  expect(await screen.findByText('Matches cannot be shown right now.')).toBeTruthy()
  await write('Idea', 'Nachtzüge')
  expect(await screen.findByText('No match found.')).toBeTruthy()
  await press('Save as typed')
  await screen.findByRole('status')
  expect(sent[0].content).toEqual({ id: expect.any(String), jar: 'movies', title: 'Nachtzüge' })
})

test('an unmatched note asks which one it is and can be matched later', async () => {
  const request = `PATCH /api/notes/${moon.id}`
  holds({ ...moon, title: 'papierm' }, { ...matchedMoon, id: 'other', title: 'x' })
  answers[search('papierm')] = { status: 200, body: [nightTrain] }
  answers[search('paper moon')] = { status: 200, body: [paperMoon] }
  answers[request] = { status: 200, body: matchedMoon }
  render(<App />)
  await press('See all notes')
  expect(screen.getAllByText('Which one?')).toHaveLength(1)
  await press(/papierm.*Which one/)
  await press('Edit')
  await press('Which one?')
  await screen.findByRole('button', { name: /Nachtzug/ })
  await write('Search', 'paper moon')
  await press(/Papiermond/)
  expect(await screen.findByRole('heading', { name: 'Papiermond' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Which one?' })).toBeNull()
  expect(sent).toEqual([{ request, content: { match: { kind: 'movie', id: 11 } } }])
})

test.each([
  ['en', 'See all notes', ['Movie, 1973, 102 min, ★ 7.7', 'Original title: Paper Moon', 'Comedy', 'A con man and a child.'], 'Trailer', 'english'],
  ['de', 'Alle Zettel ansehen', ['Film, 1973, 102 Min., ★ 7,7', 'Originaltitel: Paper Moon', 'Komödie', 'Ein Gauner und ein Kind.'], 'Trailer', 'deutsch'],
])('a matched note shows what is needed to decide in %s', async (language, all, facts, trailer, key) => {
  speak(language)
  holds(matchedMoon)
  render(<App />)
  await press(all)
  await press(/Papiermond/)
  expect(screen.getByRole('heading', { name: 'Papiermond' })).toBeTruthy()
  for (const fact of [...facts, 'Peter Bogdanovich']) expect(screen.getByText(fact)).toBeTruthy()
  expect(screen.getByRole('link', { name: trailer }).getAttribute('href')).toBe(`https://www.youtube.com/watch?v=${key}`)
})

test('a matched note whose data has run out still shows what was typed', async () => {
  holds({ ...matchedMoon, match: { ...matchedMoon.match, about: null } })
  render(<App />)
  await press('See all notes')
  await press(/papierm/)
  expect(screen.getByRole('heading', { name: 'papierm' })).toBeTruthy()
  expect(screen.queryByText('Which one?')).toBeNull()
})

test('notes are found by matched and by original title', async () => {
  holds(lighthouse, matchedMoon)
  render(<App />)
  await press('See all notes')
  for (const wanted of ['papiermond', 'paper moon', 'bogdan']) {
    await write('Search', wanted)
    await vi.waitFor(() => expect(listed()).toEqual(['Papiermond']))
  }
})

test('a fresh copy of a matched memory keeps its match', async () => {
  holds({ ...matchedMoon, state: 'done', settledAt: doneMoon.settledAt })
  answers['POST /api/notes'] = { status: 201, body: { ...matchedMoon, id: 'new' } }
  render(<App />)
  await press('See all notes')
  await press('Memories')
  await press(/Papiermond/)
  await press('Again sometime?')
  await screen.findByRole('status')
  expect(sent[0].content).toMatchObject({ title: 'papierm', match: { kind: 'movie', id: 11 } })
})

test('editing a matched note leaves its title alone', async () => {
  holds(matchedMoon)
  render(<App />)
  await press('See all notes')
  await press(/Papiermond/)
  await press('Edit')
  expect(screen.getByRole('heading', { name: 'Papiermond' })).toBeTruthy()
  expect(screen.queryByLabelText('Idea')).toBeNull()
  expect(screen.getByLabelText('Details')).toBeTruthy()
})

const crawdads = { kind: 'book', id: 21, title: 'Der Gesang der Flusskrebse', originalTitle: 'Where the Crawdads Sing', year: '2018', poster: '200', people: ['Delia Owens'] }
const noFacts = { runtime: 0, rating: 0, de: { overview: '', genres: [], trailer: '' }, en: { overview: '', genres: [], trailer: '' }, streaming: { services: null, others: null } }
const bookNote = (title: string, about: object) => ({ ...recipe, jar: 'books', title, match: { kind: 'book', id: 21, checkedAt: recipe.createdAt, about: { ...crawdads, ...noFacts, ...about } } })

test('a book is picked by cover, author and year, starting from the shelf', async () => {
  answers['GET /api/books?query=flusskreb&language=en'] = { status: 200, body: [crawdads, { ...crawdads, id: 22, title: '', originalTitle: 'Maailman mittaajat', poster: '' }] }
  answers['POST /api/notes'] = { status: 201, body: bookNote('flusskreb', {}) }
  render(<App />)
  await press('New idea')
  await press('Books')
  await write('Idea', 'flusskreb')
  const match = await vi.waitFor(() => screen.getByRole('button', { name: /Flusskrebse/ }), { timeout: 2000 })
  fireEvent.load(match.querySelector('img')!)
  expect(match.textContent).toBe('Der Gesang der FlusskrebseWhere the Crawdads SingBook, 2018Delia Owens')
  expect(match.querySelector('img')?.getAttribute('src')).toBe('/api/covers/200')
  expect(screen.getByRole('button', { name: /Maailman mittaajat/ })).toBeTruthy()
  fireEvent.click(match)
  await screen.findByRole('status')
  expect(sent[0].content).toEqual({ id: expect.any(String), jar: 'books', title: 'flusskreb', match: { kind: 'book', id: 21 } })
})

test.each([
  ['a German title is shown', 'flusskreb', {}, 'Der Gesang der Flusskrebse', ['Where the Crawdads Sing']],
  ['the typed title stays with a foreign one', 'Die Vermessung der Welt', { title: '', originalTitle: 'Maailman mittaajat' }, 'Die Vermessung der Welt', ['Maailman mittaajat']],
  ['a half-typed foreign title is completed', ' maailman mit', { title: '', originalTitle: 'Maailman mittaajat' }, 'Maailman mittaajat', []],
])('a matched book: %s', async (_, typed, about, heading, original) => {
  holds(bookNote(typed, about))
  render(<App />)
  await openJar('Books')
  await press(new RegExp(heading))
  expect(screen.getByRole('heading', { name: heading })).toBeTruthy()
  expect(screen.queryAllByText(/^(Where the Crawdads Sing|Maailman mittaajat)$/, { selector: 'p' }).map((line) => line.textContent)).toEqual(original)
  expect(screen.queryByText(/Original title/)).toBeNull()
  expect(screen.getByText('Book, 2018')).toBeTruthy()
  expect(screen.queryByText(/JustWatch/)).toBeNull()
})

test('the title of a book known only in another language can be corrected', async () => {
  const request = `PATCH /api/notes/${recipe.id}`
  const foreign = { title: '', originalTitle: 'Maailman mittaajat' }
  holds(bookNote('Die Vermesung der Welt', foreign))
  answers[request] = { status: 200, body: bookNote('Die Vermessung der Welt', foreign) }
  render(<App />)
  await openJar('Books')
  await press(/Die Vermesung/)
  await press('Edit')
  await write('Idea', 'Die Vermessung der Welt')
  await press('Save')
  expect(await screen.findByRole('heading', { name: 'Die Vermessung der Welt' })).toBeTruthy()
  expect(sent).toEqual([{ request, content: { title: 'Die Vermessung der Welt' } }])
})

test('an unmatched book asks which one it is, and the books offer no streaming switch', async () => {
  holds({ ...recipe, jar: 'books' })
  render(<App />)
  await press('Books')
  expect(screen.queryAllByRole('switch').filter((each) => !each.closest('[inert]'))).toEqual([])
  await press('See all notes')
  expect(screen.getByText('Which one?')).toBeTruthy()
})

test('the about page credits TMDB and Open Library', async () => {
  render(<App />)
  await press('Account')
  await press('About Crinkle')
  expect(screen.getByRole('img', { name: 'TMDB' })).toBeTruthy()
  expect(screen.getByText(/uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open Library' }).getAttribute('href')).toBe('https://openlibrary.org')
  expect(screen.getByRole('link', { name: 'OpenStreetMap' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'OpenFreeMap' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Google Maps' })).toBeTruthy()
})

test('a wrong match can be replaced', async () => {
  const request = `PATCH /api/notes/${moon.id}`
  holds(matchedMoon)
  answers[search('papierm')] = { status: 200, body: [nightTrain] }
  answers[request] = { status: 200, body: { ...matchedMoon, match: { ...matchedMoon.match, kind: 'tv', id: 12, about: { ...matchedMoon.match.about, title: 'Nachtzug' } } } }
  render(<App />)
  await press('See all notes')
  await press(/Papiermond/)
  await press('Edit')
  await press('Pick another match')
  await press(/Nachtzug/)
  expect(await screen.findByRole('heading', { name: 'Nachtzug' })).toBeTruthy()
  expect(sent).toEqual([{ request, content: { match: { kind: 'tv', id: 12 } } }])
})

test('a title of one letter is searched too', async () => {
  answers[search('M')] = { status: 200, body: [{ ...paperMoon, title: 'M' }] }
  render(<App />)
  await press('See all notes')
  await press('New idea')
  await write('Idea', 'M')
  expect(await screen.findByRole('button', { name: /Peter Bogdanovich/ })).toBeTruthy()
})

test('a note that was put back can be drawn again right away', async () => {
  holds(openMoon)
  answers[settleMoon] = { status: 200, body: moon }
  render(<App />)
  await press('To the open note')
  await press('Back in the jar')
  expect(await screen.findByRole('button', { name: 'Draw a note' })).toBeTruthy()
})

test('a note can be chosen on purpose from the list', async () => {
  answers[settleMoon] = { status: 200, body: openMoon }
  render(<App />)
  await press('See all notes')
  await press(/Papiermond/)
  await press('Choose this one')
  expect((await screen.findByRole('status')).textContent).toBe('This is your open note now.')
  expect(sent).toEqual([{ request: settleMoon, content: { from: 'jar', state: 'open' } }])
  expect(screen.getByRole('button', { name: 'Back in the jar' })).toBeTruthy()
  await press(/Shelf/)
  expect(screen.getByRole('button', { name: 'To the open note' })).toBeTruthy()
})

test('choosing is not offered while another note is open, and a late choice is explained', async () => {
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  answers[`PUT /api/notes/${lighthouse.id}/state`] = { status: 409, body: { error: 'another note is open' } }
  holds(lighthouse, openMoon)
  await press('Choose this one')
  expect((await screen.findByRole('alert')).textContent).toBe('Another note is open already.')
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Choose this one' })).toBeNull())
  expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
})

test('the person who did not draw unfolds the note themselves', async () => {
  holds(lighthouse, { ...openMoon, folded: true })
  answers[`POST /api/notes/${moon.id}/unfold`] = { status: 200, body: openMoon }
  render(<App />)
  expect(await screen.findByText('A note was drawn for you two. Unfold it!')).toBeTruthy()
  expect(screen.queryByText('Papiermond')).toBeNull()
  expect(screen.queryByRole('button', { name: 'To the open note' })).toBeNull()
  holds(lighthouse, openMoon)
  await press('Unfold it')
  expect(await screen.findByRole('heading', { name: 'Papiermond' })).toBeTruthy()
  await press(/Shelf/)
  expect(screen.getByRole('button', { name: 'To the open note' })).toBeTruthy()
})

test('a crumpled note can be unfolded even when it was the last one in the jar', async () => {
  holds({ ...openMoon, folded: true })
  render(<App />)
  expect(await screen.findByRole('button', { name: 'Unfold it' })).toBeTruthy()
  expect(screen.getByRole('main').querySelectorAll('.pile > span')).toHaveLength(1)
})

test('a note is only marked as unfolded once it lies open', async () => {
  const unfold = `POST /api/notes/${moon.id}/unfold`
  answers[drawMovies] = { status: 200, body: { ...openMoon, folded: true } }
  answers[unfold] = { status: 200, body: openMoon }
  const release = hold(drawMovies)
  render(<App />)
  await press('Draw a note')
  const asked = () => vi.mocked(fetch).mock.calls.map(([path, init]) => `${init?.method} ${String(path)}`)
  expect(asked()).not.toContain(unfold)
  holds(lighthouse, openMoon)
  release()
  await screen.findByRole('heading', { name: 'Papiermond' })
  await vi.waitFor(() => expect(asked()).toContain(unfold))
  await press(/Shelf/)
  expect(await screen.findByRole('button', { name: 'To the open note' })).toBeTruthy()
})

test('a crumpled note the other person settled meanwhile is explained', async () => {
  holds(lighthouse, { ...openMoon, folded: true })
  answers[`POST /api/notes/${moon.id}/unfold`] = { status: 409, body: { error: 'already settled' } }
  render(<App />)
  const button = await screen.findByRole('button', { name: 'Unfold it' })
  holds(lighthouse, doneMoon)
  fireEvent.click(button)
  expect((await screen.findByRole('alert')).textContent).toBe('This has changed in the meantime.')
  expect(await screen.findByText('Done on November 20, 2026')).toBeTruthy()
})

const streamed = (services: string[] | null, others: string[] | null, checkedAt = new Date().toISOString()) => ({
  ...matchedMoon,
  match: { ...matchedMoon.match, checkedAt, about: { ...matchedMoon.match.about, streaming: { services, others } } },
})

const openPapermoon = async () => {
  await press('See all notes')
  await press(/Papiermond/)
}

test('a matched note highlights our streaming services and credits JustWatch', async () => {
  holds(streamed(['Netflix', 'Disney+'], ['RTL+']))
  render(<App />)
  await openPapermoon()
  const services = within(screen.getByRole('list', { name: 'Streaming in Germany' }))
  expect(services.getAllByRole('listitem').map((item) => [item.textContent, item.querySelector('strong') !== null])).toEqual([
    ['Netflix', true],
    ['Disney+', true],
    ['RTL+', false],
  ])
  expect(screen.getByRole('link', { name: 'JustWatch' }).getAttribute('href')).toBe('https://www.justwatch.com')
  expect(screen.queryByText(/^As of/)).toBeNull()
})

test('a title without a subscription and outdated information are both said', async () => {
  holds(streamed([], [], '2026-11-20T12:00:00Z'))
  render(<App />)
  await openPapermoon()
  expect(screen.getByText('Not included in any subscription right now.')).toBeTruthy()
  expect(screen.getByText('As of November 20, 2026')).toBeTruthy()
})

test('streaming is left out while it is unknown and on memories', async () => {
  holds(streamed(null, null))
  render(<App />)
  await openPapermoon()
  expect(screen.queryByRole('link', { name: 'JustWatch' })).toBeNull()
  cleanup()
  holds({ ...streamed(['Netflix'], []), state: 'done', settledAt: doneMoon.settledAt })
  render(<App />)
  await press('See all notes')
  await press('Memories')
  await press(/Papiermond/)
  expect(screen.queryByText('Netflix')).toBeNull()
})

test('a draw is limited to our services only when the switch is on', async () => {
  answers[drawMovies] = { status: 200, body: openMoon }
  answers[`${drawMovies}?streaming=true`] = { status: 409, body: { error: 'nothing streams' } }
  answers[`POST /api/notes/${moon.id}/unfold`] = { status: 200, body: openMoon }
  render(<App />)
  const limit = await screen.findByRole<HTMLInputElement>('switch', { name: 'Only our services' })
  expect(limit.checked).toBe(false)
  fireEvent.click(limit)
  await press('Draw a note')
  expect((await screen.findByRole('alert')).textContent).toBe('There is nothing to draw that streams on your services right now.')
  await press('See all notes')
  await press(/To the jar/)
  expect(screen.getByRole<HTMLInputElement>('switch').checked).toBe(true)
  fireEvent.click(screen.getByRole('switch'))
  holds(lighthouse, openMoon)
  await press('Draw a note')
  expect(await screen.findByRole('heading', { name: 'Papiermond' })).toBeTruthy()
})

test('the switch is only shown when there is something to draw', async () => {
  holds({ ...openMoon, folded: true })
  render(<App />)
  await screen.findByRole('button', { name: 'Unfold it' })
  expect(screen.queryByRole('switch')).toBeNull()
})

test('the about page credits JustWatch', async () => {
  render(<App />)
  await press('Account')
  await press('About Crinkle')
  expect(screen.getByRole('link', { name: 'JustWatch' })).toBeTruthy()
})

test('streaming information that becomes outdated while the app is in the background shows its age', async () => {
  holds(streamed(['Netflix'], []))
  render(<App />)
  await openPapermoon()
  expect(screen.queryByText(/^As of/)).toBeNull()
  const later = Date.now() + 50 * 60 * 60 * 1000
  vi.spyOn(Date, 'now').mockReturnValue(later)
  comeBack()
  expect(await screen.findByText(/^As of/)).toBeTruthy()
})

const shelfJars = ['Movies & series', 'Books', 'Activities', 'Cooking', 'Eating out', 'Tours', 'Travel']

test('all seven jars are on the shelf, and the strip leads to each', async () => {
  holds(lighthouse, moon, recipe)
  render(<App />)
  const strip = within(await screen.findByRole('group', { name: 'Jars' }))
  expect(strip.getAllByRole('button').map((button) => button.textContent)).toEqual(shelfJars)
  expect(strip.getByRole('button', { pressed: true }).textContent).toBe('Movies & series')
  for (const name of shelfJars.toReversed()) {
    fireEvent.click(strip.getByRole('button', { name }))
    expect(strip.getByRole('button', { pressed: true }).textContent).toBe(name)
    expect(screen.getByRole('heading', { name }).closest('[inert]')).toBeNull()
  }
})

test('a tap on the name of the jar in front shows all jars to jump to', async () => {
  holds(lighthouse, moon, recipe)
  render(<App />)
  await press('Movies & series')
  expect(await screen.findByRole('heading', { name: 'Jars' })).toBeTruthy()
  await press(/^Travel/)
  expect(screen.getByRole('button', { pressed: true }).textContent).toBe('Travel')
})

test('the strip follows a swipe, and the shelf stays at the jar', async () => {
  const width = 390
  const { panel } = bowlOf(width, 600)
  const cooking = shelfJars.indexOf('Cooking') * panel
  holds(lighthouse, recipe)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
  render(<App />)
  const swipe = (await screen.findByRole('heading', { name: 'Cooking' })).closest('.swipe')!
  swipe.scrollLeft = cooking + width / 10
  fireEvent.scroll(swipe)
  expect(screen.getByRole('button', { pressed: true }).textContent).toBe('Cooking')
  await press('Account')
  await press(/Shelf/)
  expect(screen.getByRole('button', { pressed: true }).textContent).toBe('Cooking')
  expect(document.querySelector('.swipe')!.scrollLeft).toBe(cooking)
})

test('a draw takes a note from the jar in front', async () => {
  holds(openMoon, recipe)
  answers['POST /api/jars/cooking/draw'] = { status: 200, body: { ...recipe, state: 'open' } }
  render(<App />)
  await press('Cooking')
  holds(openMoon, { ...recipe, state: 'open' })
  await press('Draw a note')
  expect(await screen.findByRole('heading', { name: 'Omas Pfannkuchen' })).toBeTruthy()
})

test('an idea is searched as a title only while the movies jar is chosen', async () => {
  answers[search('papierm')] = { status: 200, body: [paperMoon] }
  answers['POST /api/notes'] = { status: 201, body: { ...matchedMoon, id: 'new' } }
  render(<App />)
  await press('New idea')
  await press('Cooking')
  await write('Idea', 'papierm')
  await new Promise((resolve) => setTimeout(resolve, TYPING_PAUSES_MS.books + 100))
  expect(vi.mocked(fetch).mock.calls.map(([path]) => path)).not.toContain('/api/titles?query=papierm&language=en')
  await press('Movies & series')
  await write('Idea', 'papierm')
  expect(sent).toEqual([])
  await press(/Papiermond/)
  expect(sent[0].content).toMatchObject({ jar: 'movies', title: 'papierm', match: { kind: 'movie', id: 11 } })
  expect(await screen.findByRole('button', { name: 'New idea' })).toBeTruthy()
  expect(screen.getByRole('group', { name: 'Jars' })).toBeTruthy()
})

test('an idea can go into another jar than the one in front', async () => {
  answers['POST /api/notes'] = { status: 201, body: recipe }
  render(<App />)
  await press('New idea')
  await saveIn('Cooking', 'Omas Pfannkuchen')
  expect((await screen.findByRole('status')).textContent).toBe('It is in the jar “Cooking”.')
  expect(sent[0].content).toMatchObject({ jar: 'cooking', title: 'Omas Pfannkuchen' })
})

test('a recipe can be written while adding, and a link suggests pasting it', async () => {
  holds(recipe)
  answers['POST /api/notes'] = { status: 201, body: { ...recipe, id: 'new' } }
  render(<App />)
  await openJar('Cooking')
  await press('New idea')
  await write('Idea', 'Ramen')
  const suggestion = 'Paste the recipe here too, in case the link stops working one day.'
  expect(screen.queryByText(suggestion)).toBeNull()
  await write('Link', 'https://example.com/ramen')
  expect(screen.getByText(suggestion)).toBeTruthy()
  await write('Recipe', '200 g Nudeln\n\nKochen.')
  expect(screen.queryByText(suggestion)).toBeNull()
  await press('Save')
  expect(sent[0].content).toMatchObject({ jar: 'cooking', title: 'Ramen', link: 'https://example.com/ramen', text: '200 g Nudeln\n\nKochen.' })
})

test('editing a recipe with a link alone suggests pasting the text and saves without it', async () => {
  holds({ ...recipe, link: 'https://example.com/pfannkuchen' })
  answers[`PATCH /api/notes/${recipe.id}`] = { status: 200, body: recipe }
  render(<App />)
  await openJar('Cooking')
  await press(/Omas Pfannkuchen/)
  await press('Edit')
  expect(screen.getByLabelText('Recipe')).toBeTruthy()
  expect(screen.getByText(/Paste the recipe here too/)).toBeTruthy()
  await press('Save')
  expect(await screen.findByRole('heading', { name: 'Omas Pfannkuchen' })).toBeTruthy()
})

test('fields of one kind of jar are not offered in the others', async () => {
  holds(recipe, { ...lighthouse, jar: 'activities', id: 'activity' })
  render(<App />)
  await press('Activities')
  expect(screen.queryByRole('switch')).toBeNull()
  await press('See all notes')
  expect(screen.queryByText('Which one?')).toBeNull()
  await press(/Der Leuchtturm/)
  expect(screen.queryByRole('button', { name: 'Which one?' })).toBeNull()
  await press('Edit')
  expect(screen.queryByLabelText('Recipe')).toBeNull()
  expect(screen.getByLabelText('Details')).toBeTruthy()
})

test.each([
  ['en-GB', 'Tours', 'Fits in one day', 'Travel', 'With at least one night away'],
  ['de-DE', 'Touren', 'Passt in einen Tag', 'Reisen', 'Mit mindestens einer Nacht auswärts'],
])('tours and travel explain the difference in %s', async (language, tours, oneDay, travel, overnight) => {
  speak(language)
  render(<App />)
  const strip = within(await screen.findByRole('group'))
  for (const [name, hint] of [[tours, oneDay], [travel, overnight]]) {
    fireEvent.click(strip.getByRole('button', { name }))
    expect(screen.getByText(hint).closest('[inert]')).toBeNull()
  }
})

test('the streaming switch of the movies does not limit other jars', async () => {
  holds(lighthouse, recipe)
  answers['POST /api/jars/cooking/draw'] = { status: 200, body: { ...recipe, state: 'open' } }
  render(<App />)
  fireEvent.click(await screen.findByRole('switch'))
  await press('Cooking')
  holds(lighthouse, { ...recipe, state: 'open' })
  await press('Draw a note')
  expect(await screen.findByRole('heading', { name: 'Omas Pfannkuchen' })).toBeTruthy()
})

test('after adding from the shelf the jar that got the note is in front', async () => {
  answers['POST /api/notes'] = { status: 201, body: recipe }
  render(<App />)
  await press('New idea')
  await saveIn('Cooking', 'Omas Pfannkuchen')
  await screen.findByRole('status')
  expect(screen.getByRole('button', { pressed: true }).textContent).toBe('Cooking')
})

test('every jar keeps its own draft, and cancelling drops only the shown one', async () => {
  const idea = () => screen.getByLabelText<HTMLTextAreaElement>('Idea').value
  vi.stubGlobal('confirm', () => true)
  render(<App />)
  await press('New idea')
  await press('Eating out')
  await write('Idea', 'Ramen')
  await press('Details')
  await write('Details', 'Am Fluss')
  await press('Travel')
  expect(idea()).toBe('')
  expect(screen.queryByLabelText('Details')).toBeNull()
  expect(screen.getByText('With at least one night away')).toBeTruthy()
  await write('Idea', 'Lissabon')
  await press('Eating out')
  expect(idea()).toBe('Ramen')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Details').value).toBe('Am Fluss')
  await press(/Cancel/)
  await press('New idea')
  await press('Travel')
  expect(idea()).toBe('Lissabon')
  await press('Eating out')
  expect(idea()).toBe('')
  await press(/Cancel/)
  expect(await screen.findByRole('group', { name: 'Jars' })).toBeTruthy()
})

const lakePlace = { name: 'Pragser Wildsee', latitude: 46.6947, longitude: 12.0858 }
const trip = { ...recipe, id: '3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0009', jar: 'travel', title: 'Dolomiten', place: lakePlace }
const lakeFound = { id: 'lake-id', name: 'Pragser Wildsee', area: 'Prags, Italien' }
const lakeAt = { googleId: 'lake-id', latitude: lakePlace.latitude, longitude: lakePlace.longitude }
const placeSearch = (query: string) => `GET /api/places?${new URLSearchParams({ query, language: 'en' })}`

test('a note with a place shows it on a map with buttons for both map apps', async () => {
  holds(trip)
  render(<App />)
  await openJar('Travel')
  expect(map.showMap).not.toHaveBeenCalled()
  await press(/Dolomiten/)
  await vi.waitFor(() => expect(map.showMap).toHaveBeenCalledOnce())
  expect(map.showMap.mock.calls[0][1]).toMatchObject({ language: 'en', place: lakePlace, onPin: undefined })
  expect(screen.getByText('Pragser Wildsee')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Apple Maps' }).getAttribute('href')).toBe('https://maps.apple.com/place?coordinate=46.6947,12.0858&name=Pragser%20Wildsee')
  expect(screen.getByRole('link', { name: 'Google Maps' }).getAttribute('href')).toBe('https://www.google.com/maps/search/?api=1&query=46.6947%2C12.0858')
  await press(/Travel/)
  expect(map.remove).toHaveBeenCalledOnce()
})

test('a place from Google leads to exactly this place and shows only the own title', async () => {
  holds({ ...trip, place: { ...lakeAt, name: 'Alter Titel' } })
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  expect((await screen.findByRole('link', { name: 'Google Maps' })).getAttribute('href')).toBe('https://www.google.com/maps/search/?api=1&query=46.6947%2C12.0858&query_place_id=lake-id')
  expect(screen.getByRole('link', { name: 'Apple Maps' }).getAttribute('href')).toContain('name=Dolomiten')
  expect(screen.queryByText('Alter Titel')).toBeNull()
})

test('the map buttons stay when the map does not load', async () => {
  map.showMap.mockImplementation(() => {
    throw new Error('no WebGL')
  })
  holds(trip)
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  expect(await screen.findByText('The map cannot be shown right now.')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Apple Maps' })).toBeTruthy()
})

test('a note without a place shows no map, and only some jars offer one', async () => {
  holds({ ...trip, place: null }, recipe)
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  await press('Edit')
  expect(screen.getByRole('button', { name: 'Add a place' })).toBeTruthy()
  cleanup()
  render(<App />)
  await openJar('Cooking')
  await press(/Omas Pfannkuchen/)
  await press('Edit')
  expect(screen.queryByRole('button', { name: 'Add a place' })).toBeNull()
  expect(map.showMap).not.toHaveBeenCalled()
})

test('a new travel idea shows that it searches, and a tapped place appears on a map before saving', async () => {
  answers[placeSearch('pragser')] = { status: 200, body: [lakeFound] }
  answers['GET /api/places/lake-id'] = { status: 200, body: lakeAt }
  answers['POST /api/notes'] = { status: 201, body: trip }
  const release = hold(placeSearch('pragser'))
  render(<App />)
  await press('New idea')
  await press('Travel')
  await write('Idea', 'pragser')
  expect(screen.getByRole('list', { name: 'Search for a place' }).getAttribute('aria-busy')).toBe('true')
  release()
  await press(/Pragser Wildsee/)
  await vi.waitFor(() => expect(map.showMap.mock.calls[0][1]).toMatchObject({ place: lakeAt }))
  await press('Save')
  await screen.findByRole('status')
  expect(sent[0].content).toEqual({ id: expect.any(String), jar: 'travel', title: 'pragser', text: '', link: '', place: { ...lakeAt, name: 'pragser' } })
})

test('a new tour can get an address, details and a link, and the pin keeps the last typed name', async () => {
  answers['POST /api/notes'] = { status: 201, body: { ...trip, jar: 'tours' } }
  render(<App />)
  await press('New idea')
  await press('Tours')
  await write('Idea', 'Seerunde')
  await press('Add a place')
  await vi.waitFor(() => expect(map.showMap).toHaveBeenCalled())
  await write('Search for a place', 'Hauptstraße 1')
  await screen.findByText(/place search is not available/)
  act(() => map.showMap.mock.calls.at(-1)![1].onPin({ latitude: 46.7, longitude: 12.1 }))
  await press('Details')
  await write('Details', 'Badesachen')
  await write('Link', 'https://example.com')
  expect(screen.getByRole('button', { name: 'Add a GPX file' })).toBeTruthy()
  await press('Save')
  await screen.findByRole('status')
  expect(sent[0].content).toEqual({ id: expect.any(String), jar: 'tours', title: 'Seerunde', text: 'Badesachen', link: 'https://example.com', place: { name: 'Hauptstraße 1', latitude: 46.7, longitude: 12.1 } })
})

test('a place is found by name, moved by hand and saved', async () => {
  const request = `PATCH /api/notes/${trip.id}`
  holds({ ...trip, place: null })
  answers[placeSearch('xyz')] = { status: 200, body: [] }
  answers[placeSearch('Lago')] = { status: 200, body: [lakeFound] }
  answers['GET /api/places/lake-id'] = { status: 200, body: lakeAt }
  answers[placeSearch('Lago di')] = { status: 200, body: [lakeFound] }
  answers[request] = { status: 200, body: trip }
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  await press('Edit')
  await press('Add a place')
  expect(screen.getByLabelText<HTMLInputElement>('Search for a place').value).toBe('')
  await write('Search for a place', 'xyz')
  expect(await screen.findByText('No place found.')).toBeTruthy()
  await write('Search for a place', 'Lago')
  const found = await screen.findByRole('button', { name: /Pragser Wildsee/ })
  expect(found.textContent).toBe('Pragser WildseePrags, Italien')
  expect(screen.getByText('Google Maps')).toBeTruthy()
  map.showMap.mockClear()
  await press('Set the pin yourself')
  await vi.waitFor(() => expect(map.showMap).toHaveBeenCalled())
  await write('Search for a place', 'Lago di')
  answers['GET /api/places/lake-id'] = { status: 502, body: {} }
  await press(/Pragser Wildsee/)
  expect(await screen.findByText(/place search is not available/)).toBeTruthy()
  answers['GET /api/places/lake-id'] = { status: 200, body: lakeAt }
  map.showMap.mockClear()
  await write('Search for a place', 'Lago')
  await press(/Pragser Wildsee/)
  await vi.waitFor(() => expect(map.showMap.mock.lastCall![1].place).toMatchObject(lakeAt))
  act(() => map.showMap.mock.lastCall![1].onPin({ latitude: 46.7, longitude: 12.1 }))
  await press('Save')
  expect(await screen.findByText('Pragser Wildsee')).toBeTruthy()
  expect(sent).toEqual([{ request, content: { place: { name: 'Dolomiten', latitude: 46.7, longitude: 12.1 } } }])
})

test('without the search the pin is set by hand and keeps what was typed', async () => {
  const request = `PATCH /api/notes/${trip.id}`
  holds({ ...trip, place: null })
  answers[request] = { status: 200, body: trip }
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  await press('Edit')
  await press('Add a place')
  await vi.waitFor(() => expect(map.showMap).toHaveBeenCalled())
  act(() => map.showMap.mock.calls.at(-1)![1].onPin({ latitude: 1, longitude: 2 }))
  expect(screen.getByText('Dolomiten', { selector: '.hint' })).toBeTruthy()
  map.pin.mockClear()
  await write('Search for a place', ' Unsere Bucht ')
  expect(map.pin).not.toHaveBeenCalled()
  expect(await screen.findByText(/place search is not available/)).toBeTruthy()
  await press('Save')
  await vi.waitFor(() => expect(sent).toEqual([{ request, content: { place: { name: 'Unsere Bucht', latitude: 1, longitude: 2 } } }]))
})

test('a place can be removed again', async () => {
  const request = `PATCH /api/notes/${trip.id}`
  holds(trip)
  answers[request] = { status: 200, body: { ...trip, place: null } }
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  await press('Edit')
  await press('Change the place')
  await press('Remove the place')
  expect(screen.getByRole('button', { name: 'Add a place' })).toBeTruthy()
  expect(sent).toEqual([])
  await press('Save')
  await screen.findByRole('button', { name: 'Edit' })
  expect(sent).toEqual([{ request, content: { noPlace: true } }])
})

const dinner = { ...trip, id: 'dinner', jar: 'food', title: 'Pizzeria', place: { name: 'Pizzeria', latitude: 48, longitude: 11 } }
const pinIds = (pins: { id: string }[]) => pins.map(({ id }) => id)

test('the big map shows places in jars, open and visited, but no binned or crumpled ones', async () => {
  const states = [
    { ...dinner, id: 'open', state: 'open' },
    { ...dinner, id: 'visited', state: 'done', settledAt: doneMoon.settledAt },
    { ...dinner, id: 'binned', state: 'binned', settledAt: doneMoon.settledAt },
    { ...trip, id: 'crumpled', state: 'open', folded: true },
  ]
  holds(trip, ...states, recipe)
  render(<App />)
  await press('Map')
  await vi.waitFor(() => expect(map.showPlaces).toHaveBeenCalledOnce())
  const { pins } = map.showPlaces.mock.calls[0][1]
  expect(pinIds(pins).sort()).toEqual([trip.id, 'open', 'visited'].sort())
  expect(pins.filter(({ visited }: { visited: boolean }) => visited)).toEqual([{ id: 'visited', jar: 'food', visited: true, latitude: 48, longitude: 11 }])
})

test('without any place there is no big map', async () => {
  holds(recipe, { ...trip, state: 'open', folded: true })
  render(<App />)
  await screen.findByRole('button', { name: 'Account' })
  await screen.findByText('0 notes')
  expect(screen.queryByRole('button', { name: 'Map' })).toBeNull()
})

test('the map filter and position stay while a pin is opened and closed', async () => {
  holds(trip, dinner)
  render(<App />)
  await press('Map')
  await vi.waitFor(() => expect(map.showPlaces).toHaveBeenCalledOnce())
  const filter = within(screen.getByRole('group', { name: 'Jars' }))
  expect(filter.getAllByRole('button').map((button) => button.textContent)).toEqual(['Activities', 'Eating out', 'Tours', 'Travel'])
  fireEvent.click(filter.getByRole('button', { name: 'Eating out' }))
  expect(pinIds(map.show.mock.lastCall![0])).toEqual([trip.id])
  const view = { center: [12, 46], zoom: 9 }
  act(() => map.showPlaces.mock.calls[0][1].onMove(view))
  act(() => map.showPlaces.mock.calls[0][1].onSelect([trip.id]))
  expect(await screen.findByRole('heading', { name: 'Dolomiten' })).toBeTruthy()
  await press('Edit')
  await press(/Cancel/)
  await press(/Map/)
  await vi.waitFor(() => expect(map.showPlaces).toHaveBeenCalledTimes(2))
  expect(map.showPlaces.mock.calls[1][1].view).toEqual(view)
  expect(pinIds(map.showPlaces.mock.calls[1][1].pins)).toEqual([trip.id])
  expect(screen.getByRole('button', { name: 'Eating out' }).getAttribute('aria-pressed')).toBe('false')
})

test('several notes at the same place are listed to choose from', async () => {
  holds(dinner, { ...dinner, id: 'second', title: 'Biergarten', state: 'done', settledAt: doneMoon.settledAt })
  render(<App />)
  await press('Map')
  await vi.waitFor(() => expect(map.showPlaces).toHaveBeenCalledOnce())
  const scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView
  act(() => map.showPlaces.mock.calls[0][1].onSelect(['dinner', 'second']))
  expect(scrollIntoView).toHaveBeenCalledOnce()
  await press(/Biergarten/)
  expect(screen.getByRole('heading', { name: 'Biergarten' })).toBeTruthy()
})

const photosOfMoon = (...photos: string[]) => ({ ...doneMoon, photos })
const photoOfMoon = (photo: string) => `/api/notes/${moon.id}/photos/${photo}`

async function openMemory() {
  await press('See all notes')
  await press('Memories')
  await press(/Papiermond/)
}

function choosePhotos(...names: string[]) {
  let count = 0
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `0-0-0-0-${names[count++]}`)
  fireEvent.change(screen.getByLabelText('Add photos'), { target: { files: names.map((name) => new File([name], `${name}.heic`)) } })
}

test('photos are shrunk and uploaded one by one with visible progress', async () => {
  holds(doneMoon)
  const [first, second] = ['0-0-0-0-a', '0-0-0-0-b']
  answers[`PUT ${photoOfMoon(first)}`] = { status: 200, body: photosOfMoon(first) }
  answers[`PUT ${photoOfMoon(second)}`] = { status: 200, body: photosOfMoon(first, second) }
  const release = hold(`PUT ${photoOfMoon(second)}`)
  render(<App />)
  await openMemory()
  choosePhotos('a', 'b')
  expect(await screen.findByText(/Uploading photo 2 of 2/)).toBeTruthy()
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('1')
  release()
  expect((await screen.findByAltText('Photo 2 of 2')).getAttribute('src')).toBe(photoOfMoon(second))
  expect(screen.queryByRole('progressbar')).toBeNull()
  expect(shrink).toHaveBeenCalledTimes(2)
})

test('a failed upload keeps the memory and sends the same photo on another try', async () => {
  holds(doneMoon)
  const [first, second] = ['0-0-0-0-a', '0-0-0-0-b']
  answers[`PUT ${photoOfMoon(first)}`] = 'offline'
  answers[`PUT ${photoOfMoon(second)}`] = { status: 200, body: photosOfMoon(second) }
  render(<App />)
  await openMemory()
  choosePhotos('a', 'b')
  expect((await screen.findByRole('alert')).textContent).toBe('One photo was not uploaded.')
  expect(screen.getByRole('heading', { name: 'Papiermond' })).toBeTruthy()
  expect(screen.getByAltText('Photo 1 of 1')).toBeTruthy()
  answers[`PUT ${photoOfMoon(first)}`] = { status: 200, body: photosOfMoon(second, first) }
  await press('Try again')
  expect(await screen.findByAltText('Photo 2 of 2')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('only as many photos are taken as still fit, and none when a memory is full', async () => {
  holds(photosOfMoon('1', '2', '3', '4'))
  answers[`PUT ${photoOfMoon('0-0-0-0-a')}`] = { status: 200, body: photosOfMoon('1', '2', '3', '4', '0-0-0-0-a') }
  render(<App />)
  await openMemory()
  expect(screen.getByText('One more photo fits.')).toBeTruthy()
  choosePhotos('a', 'b')
  expect(await screen.findByAltText('Photo 5 of 5')).toBeTruthy()
  expect(shrink).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: 'Add photos' })).toBeNull()
})

test('a photo opens in full size and is deleted only after asking', async () => {
  holds(photosOfMoon('1', '2'))
  answers[`DELETE ${photoOfMoon('1')}`] = { status: 200, body: photosOfMoon('2') }
  const agree = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', agree)
  render(<App />)
  await openMemory()
  await press('Photo 1 of 2')
  expect((await screen.findByAltText('Photo 1 of 2')).className).toBe('photo')
  await press('Delete photo')
  expect(fetch).not.toHaveBeenCalledWith(photoOfMoon('1'), expect.anything())
  await press('Delete photo')
  expect(await screen.findByAltText('Photo 1 of 1')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Papiermond' })).toBeTruthy()
})

test('a photo that cannot load says so and can still be deleted', async () => {
  holds(photosOfMoon('1'))
  render(<App />)
  await openMemory()
  await press('Photo 1 of 1')
  fireEvent.error(await screen.findByAltText('Photo 1 of 1'))
  expect(screen.getByRole('alert').textContent).toBe('This photo cannot be shown right now.')
  expect(screen.getByRole('button', { name: 'Delete photo' })).toBeTruthy()
})

test('a note that is not done yet takes no photos', async () => {
  holds(moon)
  render(<App />)
  await press('See all notes')
  await press(/Papiermond/)
  expect(screen.queryByRole('button', { name: 'Add photos' })).toBeNull()
})

test('an upload goes on and can be repeated after leaving the memory', async () => {
  holds(doneMoon)
  const failing = `PUT ${photoOfMoon('0-0-0-0-a')}`
  answers[failing] = 'offline'
  const release = hold(failing)
  render(<App />)
  await openMemory()
  choosePhotos('a')
  await screen.findByRole('progressbar')
  await press(/Memories/)
  release()
  await press(/Papiermond/)
  expect((await screen.findByRole('alert')).textContent).toBe('One photo was not uploaded.')
  answers[failing] = { status: 200, body: photosOfMoon('0-0-0-0-a') }
  await press('Try again')
  expect(await screen.findByAltText('Photo 1 of 1')).toBeTruthy()
})

test('a photo that arrived although its answer was lost is not reported missing', async () => {
  holds(photosOfMoon('1', '2', '3'))
  answers[`PUT ${photoOfMoon('0-0-0-0-a')}`] = 'offline'
  answers[`PUT ${photoOfMoon('0-0-0-0-b')}`] = 'offline'
  render(<App />)
  await openMemory()
  choosePhotos('a', 'b')
  expect((await screen.findByRole('alert')).textContent).toBe('2 photos were not uploaded.')
  holds(photosOfMoon('1', '2', '3', '0-0-0-0-a'))
  act(comeOnline)
  expect(await screen.findByText('One photo was not uploaded.')).toBeTruthy()
  answers[`PUT ${photoOfMoon('0-0-0-0-b')}`] = { status: 200, body: photosOfMoon('1', '2', '3', '0-0-0-0-a', '0-0-0-0-b') }
  await press('Try again')
  expect(await screen.findByAltText('Photo 5 of 5')).toBeTruthy()
})

const lakeLoop = { ...recipe, jar: 'tours', title: 'Seerunde' }
const editLakeLoop = `PATCH /api/notes/${lakeLoop.id}`
const oldRoute = [[[11, 47], [11.1, 47.1]]]
const point = (kind: string, longitude: number | string, latitude: number | string) =>
  `<${kind} lat="${latitude}" lon="${longitude}"><ele>1500</ele><time>2026-07-04T08:00:00Z</time></${kind}>`
const gpx = (content: string) => `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">${content}</gpx>`

async function openTour(note: object = lakeLoop) {
  holds(note)
  render(<App />)
  await openJar('Tours')
  await press(/Seerunde/)
}

const editTour = () => press('Edit')

async function chooseGpx(label: string, content: string, size?: number) {
  const file = new File([content], 'tour.gpx')
  if (size) Object.defineProperty(file, 'size', { value: size })
  fireEvent.change(await screen.findByLabelText(label, { selector: 'input' }), { target: { files: [file] } })
}

const sentRoute = () => vi.waitFor(() => {
  const [change, ...others] = sent.filter(({ request }) => request === editLakeLoop)
  expect(change).toBeTruthy()
  expect(others).toEqual([])
  return change.content
})

test('the route of a GPX file is simplified without times, drawn, and its start becomes the place', async () => {
  const twoSegments = gpx(`<wpt lat="1" lon="1"/><trk>
    <trkseg>${point('trkpt', 12.0800001, 46.69)}${point('trkpt', 12.085, 46.69)}${point('trkpt', 12.09, 46.69)}${point('trkpt', 12.09, 46.7)}</trkseg>
    <trkseg>${point('trkpt', 13, 46)}</trkseg>
  </trk><trk><trkseg>${point('trkpt', 12.1, 46.71)}${point('trkpt', 12.11, 46.72)}</trkseg></trk>`)
  const route = [[[12.08, 46.69], [12.09, 46.69], [12.09, 46.7]], [[12.1, 46.71], [12.11, 46.72]]]
  const place = { name: 'Seerunde', latitude: 46.69, longitude: 12.08 }
  answers[editLakeLoop] = { status: 200, body: { ...lakeLoop, route, place } }
  await openTour()
  await editTour()
  await chooseGpx('Add a GPX file', twoSegments)
  await screen.findByRole('button', { name: 'Replace the GPX file' })
  await press('Save')
  expect(await sentRoute()).toEqual({ route, place })
  await vi.waitFor(() => expect(map.showMap).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ route, place })))
})

test('a file with only a planned route works, and a place that was set stays', async () => {
  answers[editLakeLoop] = { status: 200, body: { ...lakeLoop, place: lakePlace, route: oldRoute } }
  await openTour({ ...lakeLoop, place: lakePlace })
  await editTour()
  await chooseGpx('Add a GPX file', gpx(`<rte>${point('rtept', 11, 47)}${point('rtept', 11.1, 47.1)}</rte>`))
  await screen.findByRole('button', { name: 'Replace the GPX file' })
  await press('Save')
  expect(await sentRoute()).toEqual({ route: oldRoute })
})

test('a long recording is reduced to what the server takes', async () => {
  const zigzag = Array.from({ length: 5000 }, (_, index) => point('trkpt', 11 + index / 10_000, 47 + (index % 2) / 1000))
  answers[editLakeLoop] = { status: 200, body: { ...lakeLoop, route: oldRoute } }
  await openTour()
  await editTour()
  await chooseGpx('Add a GPX file', gpx(`<trk><trkseg>${zigzag.join('')}</trkseg></trk>`))
  await screen.findByRole('button', { name: 'Replace the GPX file' })
  await press('Save')
  const [line] = (await sentRoute()).route as number[][][]
  expect(line.length).toBeLessThanOrEqual(1000)
  expect([line[0], line.at(-1)]).toEqual([[11, 47], [11.4999, 47.001]])
})

const unreadable = 'No route can be read from this file. Please choose a GPX file.'
const tooBig = 'This file is too big for a tour. Please choose a smaller one.'
const shortLine = `<trkseg>${point('trkpt', 11, 47)}${point('trkpt', 11.1, 47.1)}</trkseg>`

test.each<[string, string, string, number?]>([
  ['a cut-off file', gpx(shortLine).slice(0, -20), unreadable],
  ['another kind of file', 'JFIF', unreadable],
  ['a file without a route', gpx('<wpt lat="47" lon="11"/>'), unreadable],
  ['a point without a latitude', gpx(`<trk><trkseg>${point('trkpt', 11, 47)}<trkpt lon="11"/></trkseg></trk>`), unreadable],
  ['an impossible point', gpx(`<trk><trkseg>${point('trkpt', 11, 47)}${point('trkpt', 11, 91)}</trkseg></trk>`), unreadable],
  ['a file of many megabytes', gpx(shortLine), tooBig, 21 * 1024 * 1024],
  ['a recording in too many pieces', gpx(shortLine.repeat(501)), tooBig],
])('%s is refused with a clear message', async (_, content, message, size) => {
  await openTour()
  await editTour()
  await chooseGpx('Add a GPX file', content, size)
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(sent).toEqual([])
})

test('without a share sheet the GPX file is offered as a download', async () => {
  await openTour({ ...lakeLoop, route: oldRoute })
  expect(await screen.findByRole('button', { name: 'Download the GPX file' })).toBeTruthy()
})

test('a route is shared as a GPX file that reads back the same', async () => {
  const route: Route = [[[12.08, 46.69], [12.09, 46.7]], [[12.1, 46.71], [12.11, 46.72]]]
  const share = vi.fn<(data: ShareData) => Promise<void>>(async () => {})
  vi.stubGlobal('navigator', { onLine: true, language: 'en', languages: ['en'], canShare: () => true, share })
  await openTour({ ...lakeLoop, title: 'Seerunde <1/2> & zurück', route })
  await press('Share the GPX file')
  const [file] = share.mock.calls[0][0].files!
  expect(file.name).toBe('Seerunde 1 2 & zurück.gpx')
  expect(await readRoute(file)).toEqual(route)
  expect(await file.text()).toContain('<name>Seerunde &lt;1/2&gt; &amp; zurück</name>')
})

test('a GPX file is replaced and, only after asking, removed', async () => {
  const route = [[[12, 46], [12.1, 46.1]]]
  const confirmed = vi.fn(() => false)
  vi.stubGlobal('confirm', confirmed)
  answers[editLakeLoop] = { status: 200, body: { ...lakeLoop, route } }
  await openTour({ ...lakeLoop, route: oldRoute })
  await vi.waitFor(() => expect(map.showMap).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ route: oldRoute })))
  await editTour()
  await chooseGpx('Replace the GPX file', gpx(`<trk><trkseg>${point('trkpt', 12, 46)}${point('trkpt', 12.1, 46.1)}</trkseg></trk>`))
  await vi.waitFor(() => expect(map.showMap).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ route })))
  await press('Save')
  expect(await sentRoute()).toMatchObject({ route })
  await vi.waitFor(() => expect(map.showMap).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ route })))

  sent = []
  answers[editLakeLoop] = { status: 200, body: lakeLoop }
  await editTour()
  await press('Remove the GPX file')
  expect(screen.getByRole('button', { name: 'Replace the GPX file' })).toBeTruthy()
  confirmed.mockReturnValue(true)
  await press('Remove the GPX file')
  expect(await screen.findByLabelText('Add a GPX file', { selector: 'input' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Remove the GPX file' })).toBeNull()
  expect(sent).toEqual([])
  await press('Save')
  expect(await sentRoute()).toEqual({ noRoute: true })
})

test('only tours offer a GPX file, and any file can be tapped in the picker', async () => {
  await openTour()
  await editTour()
  expect((await screen.findByLabelText('Add a GPX file', { selector: 'input' })).hasAttribute('accept')).toBe(false)
  cleanup()
  holds(trip)
  render(<App />)
  await openJar('Travel')
  await press(/Dolomiten/)
  await press('Edit')
  await screen.findByRole('button', { name: 'Change the place' })
  expect(screen.queryByLabelText('Add a GPX file')).toBeNull()
})

test('a fresh copy of a tour keeps its route', async () => {
  holds({ ...lakeLoop, state: 'done', settledAt: '2026-11-20T18:30:00Z', route: oldRoute })
  render(<App />)
  await openJar('Tours')
  await press('Memories')
  await press(/Seerunde/)
  await press('Again sometime?')
  await vi.waitFor(() => expect(sent).toMatchObject([{ request: 'POST /api/notes', content: { route: oldRoute } }]))
})

test('replacing a wrong file moves the place along when it is still the old start', async () => {
  const place = { name: 'Parkplatz', latitude: 47, longitude: 11 }
  answers[editLakeLoop] = { status: 200, body: lakeLoop }
  await openTour({ ...lakeLoop, route: oldRoute, place })
  await editTour()
  map.showMap.mockClear()
  await chooseGpx('Replace the GPX file', gpx(`<trk><trkseg>${point('trkpt', 12, 46)}${point('trkpt', 12.1, 46.1)}</trkseg></trk>`))
  await vi.waitFor(() => expect(map.showMap).toHaveBeenCalled())
  await press('Save')
  expect(await sentRoute()).toEqual({ route: [[[12, 46], [12.1, 46.1]]], place: { name: 'Parkplatz', latitude: 46, longitude: 12 } })
})
