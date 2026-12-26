const UNAUTHORIZED = 401

export class SignedOutError extends Error {}

async function request(method: string, path: string): Promise<Response> {
  const response = await fetch(path, { method })
  if (response.status === UNAUTHORIZED) throw new SignedOutError()
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`)
  return response
}

export type Person = { name: string }

export async function me(): Promise<Person> {
  return (await request('GET', '/api/me')).json()
}

export async function signOut(): Promise<void> {
  await request('POST', '/api/sign-out')
}

export async function signOutOthers(): Promise<void> {
  await request('POST', '/api/sign-out-others')
}
