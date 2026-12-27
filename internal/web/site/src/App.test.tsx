import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App.tsx'

type Answer = { status: number; body?: unknown }

const signedIn: Answer = { status: 200, body: { name: 'Alex' } }
const signedOut: Answer = { status: 401, body: { error: 'signed out' } }

const lighthouse = {
  id: '3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0001',
  jar: 'movies',
  state: 'jar',
  title: 'Der Leuchtturm',
  text: 'Mit Untertiteln\nund Popcorn',
  link: 'https://example.com/leuchtturm',
  author: 'Alex',
  createdAt: '2026-10-05T18:30:00Z',
}
const moon = { ...lighthouse, id: '3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0002', title: 'Papiermond', text: '', link: '', author: 'Robin' }
const openMoon = { ...moon, state: 'open' }
const drawMovies = 'POST /api/jars/movies/draw'
const duplicate: Answer = { status: 409, body: { error: 'duplicate', author: 'Robin' } }

let answers: Record<string, Answer | 'offline'>
let held: Record<string, Promise<void>>
let sent: { request: string; content: Record<string, string> }[]

function speak(...languages: string[]) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages)
}

beforeEach(() => {
  sent = []
  held = {}
  answers = { 'GET /api/me': signedIn, 'GET /api/notes': { status: 200, body: [lighthouse, moon] }, 'POST /api/sign-out': { status: 204 }, 'POST /api/sign-out-others': { status: 204 } }
  speak('en-GB')
  history.replaceState(null, '', '/')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('scrollTo', () => Promise.resolve())
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const request = `${init?.method ?? 'GET'} ${path}`
    if (init?.body) sent.push({ request, content: JSON.parse(String(init.body)) })
    const answer = answers[request]
    await held[request]
    if (answer === undefined || answer === 'offline') throw new TypeError('Load failed')
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status })
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))

const write = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } })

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

test('a signed-in person sees their name on the account page', async () => {
  render(<App />)
  await press('Account')
  expect(await screen.findByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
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

test('a failed sign-out is reported and does not look signed out', async () => {
  answers['POST /api/sign-out'] = 'offline'
  render(<App />)
  await press('Account')
  await press('Sign out')
  expect((await screen.findByRole('alert')).textContent).toBe('Crinkle cannot be reached.')
  expect(screen.getByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
})

test.each<Answer | 'offline'>(['offline', { status: 500 }])('an unreachable server offers another try', async (answer) => {
  answers['GET /api/me'] = answer
  render(<App />)
  const retry = await screen.findByRole('button', { name: 'Try again' })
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

test('the app opens on the shelf with only the jars that are built', async () => {
  render(<App />)
  expect(await screen.findByRole('heading', { name: 'Movies & series' })).toBeTruthy()
  expect(screen.getByText('2 notes')).toBeTruthy()
  expect(screen.queryByText(/Books/)).toBeNull()
})

test('a jar looks fuller the more notes it holds', async () => {
  const balls: number[] = []
  for (const count of [0, 1, 5, 12]) {
    holds(...Array.from({ length: count }, (_, i) => ({ ...moon, id: String(i) })))
    render(<App />)
    await screen.findByRole('heading', { name: 'Movies & series' })
    balls.push(screen.getByRole('main').querySelectorAll('img, image').length)
    cleanup()
  }
  expect(balls).toEqual([0, 1, 5, 12])
})

test('an idea is saved with plus, typing and a tap on a jar', async () => {
  answers['POST /api/notes'] = { status: 201, body: { ...moon, id: 'new', title: ' Nachtzug ' } }
  render(<App />)
  await press('New idea')
  await write('Idea', ' Nachtzug ')
  await press('Movies & series')
  expect((await screen.findByRole('status')).textContent).toBe('It is in the jar “Movies & series”.')
  expect(screen.getByText('3 notes')).toBeTruthy()
  expect(sent).toEqual([{ request: 'POST /api/notes', content: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), jar: 'movies', title: ' Nachtzug ' } }])
})

test('inside a jar the jar step is skipped', async () => {
  answers['POST /api/notes'] = { status: 201, body: { ...moon, id: 'new', title: 'Nachtzug' } }
  render(<App />)
  await press('See all notes')
  await press('New idea')
  await write('Idea', 'Nachtzug')
  expect(screen.queryByRole('button', { name: 'Movies & series' })).toBeNull()
  await press('Put it in the jar')
  expect(await screen.findByRole('button', { name: /Nachtzug/ })).toBeTruthy()
  expect(sent[0].content.jar).toBe('movies')
})

test('an empty idea is not sent', async () => {
  render(<App />)
  await press('New idea')
  await write('Idea', '  ')
  await press('Movies & series')
  expect(sent).toEqual([])
  expect(document.activeElement).toBe(screen.getByLabelText('Idea'))
})

test('trying again after a lost connection sends the same note, a changed idea a new one', async () => {
  answers['POST /api/notes'] = 'offline'
  render(<App />)
  await press('New idea')
  await write('Idea', 'Nachtzug')
  await press('Movies & series')
  expect((await screen.findByRole('alert')).textContent).toBe('Crinkle cannot be reached.')
  await press('Movies & series')
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  await screen.findByRole('alert')
  await write('Idea', 'Nachtzug nach Norden')
  await press('Movies & series')
  await vi.waitFor(() => expect(sent).toHaveLength(3))
  const [first, second, third] = sent.map(({ content }) => content.id)
  expect(second).toBe(first)
  expect(third).not.toBe(first)
})

test.each<[string, Answer, string]>([
  ['a duplicate', duplicate, 'This is already in the jar, added by Robin.'],
  ['a note that is too long', { status: 413, body: { error: 'note too long' } }, 'That is too long. Please shorten it.'],
])('%s is explained and the text stays', async (_, answer, message) => {
  answers['POST /api/notes'] = answer
  render(<App />)
  await press('New idea')
  await write('Idea', 'papiermond')
  await press('Movies & series')
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(screen.getByLabelText<HTMLTextAreaElement>('Idea').value).toBe('papiermond')
})

test('the notes of a jar can be searched by title, text and author', async () => {
  render(<App />)
  await press('See all notes')
  const titles = () => within(screen.getByRole('list')).queryAllByRole('button').map((note) => note.querySelector('b')?.textContent)
  expect(titles()).toEqual(['Der Leuchtturm', 'Papiermond'])
  for (const [wanted, found] of [['LEUCHT', 'Der Leuchtturm'], ['popcorn', 'Der Leuchtturm'], [' robin ', 'Papiermond']]) {
    await write('Search', wanted)
    expect(titles()).toEqual([found])
  }
  await write('Search', 'xyz')
  expect(titles()).toEqual([])
  expect(screen.getByText('No note found')).toBeTruthy()
})

test('an open note shows everything and its link opens on the phone', async () => {
  render(<App />)
  await press('See all notes')
  await press(/Der Leuchtturm/)
  expect(screen.getByRole('heading', { name: 'Der Leuchtturm' })).toBeTruthy()
  expect(screen.getByText(/Mit Untertiteln/).textContent).toBe(lighthouse.text)
  expect(screen.getByText(/Alex, October 5, 2026/)).toBeTruthy()
  const link = screen.getByRole('link', { name: lighthouse.link })
  expect(link.getAttribute('href')).toBe(lighthouse.link)
  expect(link.getAttribute('rel')).toBe('noreferrer')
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
  document.dispatchEvent(new Event('visibilitychange'))
  expect(await screen.findByText('2 notes')).toBeTruthy()
})

test('returning without a connection keeps what is being written', async () => {
  render(<App />)
  await press('New idea')
  await write('Idea', 'Nachtzug')
  answers['GET /api/me'] = 'offline'
  document.dispatchEvent(new Event('visibilitychange'))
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
  answers['POST /api/notes'] = 'offline'
  const release = hold('POST /api/notes')
  render(<App />)
  await press('New idea')
  await write('Idea', 'Nachtzug')
  await press('Movies & series')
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
  document.dispatchEvent(new Event('visibilitychange'))
  await press('Movies & series')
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
  const link = screen.getByRole('link', { name: 'www.example.com/leuchtturm' })
  expect(link.getAttribute('href')).toBe('https://www.example.com/leuchtturm')
})

test('a new note is visible even after a search', async () => {
  answers['POST /api/notes'] = { status: 201, body: { ...moon, id: 'new', title: 'Nachtzug' } }
  render(<App />)
  await press('See all notes')
  await write('Search', 'xyz')
  await press('New idea')
  await write('Idea', 'Nachtzug')
  await press('Put it in the jar')
  expect(await screen.findByRole('button', { name: /Nachtzug/ })).toBeTruthy()
})

test('the button opens a random note and shows who wrote it and when', async () => {
  answers[drawMovies] = { status: 200, body: openMoon }
  render(<App />)
  await screen.findByText('2 notes')
  holds(lighthouse, openMoon)
  await press('Open any note')
  expect(await screen.findByRole('heading', { name: 'Papiermond' })).toBeTruthy()
  expect(screen.getByText(/Robin, October 5, 2026/)).toBeTruthy()
  await press(/Shelf/)
  expect(screen.getByText('1 note')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Open any note' })).toBeNull()
})

test('an open note is there for both people and blocks another draw', async () => {
  holds(lighthouse, openMoon)
  render(<App />)
  await press('To the open note')
  expect(screen.getByRole('heading', { name: 'Papiermond' })).toBeTruthy()
})

test.each([
  ['Done', 'done', 'Done!', '1 note'],
  ['Throw away', 'binned', 'Thrown away.', '1 note'],
  ['Back in the jar', 'jar', 'It is back in the jar.', '2 notes'],
])('an open note can be settled with %s', async (label, state, message, left) => {
  const request = `PUT /api/notes/${moon.id}/state`
  holds(lighthouse, openMoon)
  answers[request] = { status: 200, body: { ...moon, state } }
  render(<App />)
  await press('To the open note')
  await press(label)
  expect((await screen.findByRole('status')).textContent).toBe(message)
  expect(sent).toEqual([{ request, content: { state } }])
  expect(screen.getByText(left)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Open any note' })).toBeTruthy()
})

test('a note the other person settled first is explained and disappears', async () => {
  holds(lighthouse, openMoon)
  answers[`PUT /api/notes/${moon.id}/state`] = { status: 409, body: { error: 'not open' } }
  render(<App />)
  await press('To the open note')
  holds(lighthouse)
  await press('Done')
  expect((await screen.findByRole('alert')).textContent).toBe('This has changed in the meantime.')
  await vi.waitFor(() => expect(screen.queryByRole('heading', { name: 'Papiermond' })).toBeNull())
})

test('drawing without a connection explains that it needs one', async () => {
  answers[drawMovies] = 'offline'
  render(<App />)
  await press('Open any note')
  expect((await screen.findByRole('alert')).textContent).toBe('Drawing needs a connection. Please try again.')
  answers[drawMovies] = { status: 200, body: openMoon }
  holds(lighthouse, openMoon)
  await press('Open any note')
  expect(await screen.findByRole('heading', { name: 'Papiermond' })).toBeTruthy()
})

test('drawing from an empty jar is not offered', async () => {
  holds()
  render(<App />)
  await screen.findByRole('button', { name: 'Write the first note' })
  expect(screen.queryByRole('button', { name: 'Open any note' })).toBeNull()
})

test('news from the other person does not interrupt a draw', async () => {
  answers[drawMovies] = { status: 200, body: openMoon }
  const release = hold(drawMovies)
  render(<App />)
  await press('Open any note')
  holds(lighthouse, moon, { ...moon, id: 'other', title: 'Nachtzug' })
  document.dispatchEvent(new Event('visibilitychange'))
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
  await press('Open any note')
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
