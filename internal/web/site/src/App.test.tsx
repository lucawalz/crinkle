import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App.tsx'

type Answer = { status: number; body?: unknown }

const signedIn: Answer = { status: 200, body: { name: 'Alex' } }
const signedOut: Answer = { status: 401, body: { error: 'signed out' } }

let answers: Record<string, Answer | 'offline'>

function speak(...languages: string[]) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages)
}

beforeEach(() => {
  answers = { 'GET /api/me': signedIn, 'POST /api/sign-out': { status: 204 }, 'POST /api/sign-out-others': { status: 204 } }
  speak('en-GB')
  history.replaceState(null, '', '/')
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const answer = answers[`${init?.method ?? 'GET'} ${path}`]
    if (answer === undefined || answer === 'offline') throw new TypeError('Load failed')
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status })
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('a signed-in person sees their name', async () => {
  render(<App />)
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
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeTruthy()
})

test('signing out other devices is confirmed and keeps this one signed in', async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out my other devices' }))
  expect((await screen.findByRole('status')).textContent).toBe('Your other devices are signed out.')
  expect(screen.getByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
})

test('a session that ended meanwhile opens the sign-in page', async () => {
  render(<App />)
  const button = await screen.findByRole('button', { name: 'Sign out my other devices' })
  answers['POST /api/sign-out-others'] = signedOut
  fireEvent.click(button)
  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeTruthy()
})

test('a failed sign-out is reported and does not look signed out', async () => {
  answers['POST /api/sign-out'] = 'offline'
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Crinkle cannot be reached.')
  expect(screen.getByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
})

test.each<Answer | 'offline'>(['offline', { status: 500 }])('an unreachable server offers another try', async (answer) => {
  answers['GET /api/me'] = answer
  render(<App />)
  const retry = await screen.findByRole('button', { name: 'Try again' })
  answers['GET /api/me'] = signedIn
  fireEvent.click(retry)
  expect(await screen.findByRole('heading', { name: 'Hello, Alex' })).toBeTruthy()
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
