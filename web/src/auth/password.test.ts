// Changing your own password (#701): the rules, and what each answer of
// `POST /api/v1/auth/password` means for the page and the session.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { demoResponse, setDemoAuth } from '../demo/install.ts'
import { changePassword, ruleBreak } from './password.ts'
import { authState, csrfToken, refreshSession, resetAuth } from './session.ts'

const reply = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

const signedIn = { status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'old' } as const
let answer: () => Response | Promise<Response>
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  resetAuth(signedIn)
  fetchMock = vi.fn(async (path: string) =>
    path === '/api/v1/auth/session' ? reply({ authenticated: true, user: { username: 'admin', role: 'admin' }, csrf_token: 'new' }, 200) : answer(),
  )
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  setDemoAuth('signed-in')
})

describe('new password rules (the server’s check_new_password)', () => {
  it('needs 12 characters, at most 256 bytes and no control characters', () => {
    expect(ruleBreak('a'.repeat(11))).toBe('short')
    expect(ruleBreak('a'.repeat(12))).toBeUndefined()
    // Characters, not bytes, for the minimum; bytes for the maximum.
    expect(ruleBreak('é'.repeat(12))).toBeUndefined()
    expect(ruleBreak('a'.repeat(256))).toBeUndefined()
    expect(ruleBreak('a'.repeat(257))).toBe('long')
    expect(ruleBreak('日'.repeat(86))).toBe('long')
    expect(ruleBreak('twelve chars\tok')).toBe('control')
    expect(ruleBreak('twelve chars\nok')).toBe('control')
  })
})

describe('changePassword', () => {
  it('sends both passwords with the CSRF token, then takes the new session’s token', async () => {
    answer = () => new Response(null, { status: 204 })
    expect(await changePassword('old password 1', 'new password 2')).toEqual({ kind: 'changed' })
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(path).toBe('/api/v1/auth/password')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ 'X-CSRF-Token': 'old' })
    expect(JSON.parse(init.body as string)).toEqual({ current_password: 'old password 1', new_password: 'new password 2' })
    expect(csrfToken()).toBe('new')
  })

  it('keeps the session on a wrong current password, and ends it on a 401', async () => {
    answer = () => reply({ error: "That isn't your current password.", wrong_password: true }, 403)
    expect(await changePassword('wrong', 'new password 2')).toEqual({ kind: 'wrong' })
    expect(authState().status).toBe('signed-in')
    // The CSRF check's 403 has no flag: not a wrong password.
    answer = () => reply({ error: 'CSRF token missing or wrong.' }, 403)
    expect((await changePassword('x', 'new password 2')).kind).toBe('failed')
    expect(authState().status).toBe('signed-in')
    // An expired session on this endpoint is a session that ended.
    answer = () => reply({ error: 'Sign in first.' }, 401)
    expect(await changePassword('x', 'new password 2')).toEqual({ kind: 'ended' })
    expect(authState()).toEqual({ status: 'signed-out', expired: true })
  })

  it('words a refused rule, the rate limit, a busy hotspot and no answer', async () => {
    answer = () => reply({ error: 'The password must not contain control characters.' }, 422)
    expect(await changePassword('a', 'b')).toEqual({ kind: 'rule', text: 'The password must not contain control characters.' })
    answer = () => reply({}, 422)
    expect((await changePassword('a', 'b')).kind).toBe('rule')
    answer = () => reply({ error: 'Too many failed attempts.' }, 429, { 'Retry-After': '300' })
    expect(await changePassword('a', 'b', () => 1_000)).toEqual({ kind: 'limited', until: 301_000 })
    answer = () => reply({ error: 'Too many.' }, 429)
    expect(await changePassword('a', 'b', () => 0)).toEqual({ kind: 'limited', until: 60_000 })
    answer = () => reply({ error: 'The hotspot is busy.' }, 503, { 'Retry-After': '2' })
    expect(await changePassword('a', 'b')).toEqual({ kind: 'busy' })
    answer = () => new Response('oops', { status: 500 })
    const failed = await changePassword('a', 'b')
    expect(failed.kind).toBe('failed')
    expect(failed.kind === 'failed' && failed.text).toBeTruthy()
    answer = () => Promise.reject(new TypeError('offline'))
    expect(await changePassword('a', 'b')).toEqual({ kind: 'failed' })
  })
})

describe('refreshSession', () => {
  it('signs out when the new session is gone, and keeps the state when unreachable', async () => {
    fetchMock.mockImplementationOnce(async () => reply({ authenticated: false, setup_required: true }, 200))
    await refreshSession()
    expect(authState()).toEqual({ status: 'setup' })
    resetAuth(signedIn)
    fetchMock.mockImplementationOnce(async () => Promise.reject(new TypeError('offline')))
    await refreshSession()
    expect(authState()).toEqual(signedIn)
  })

  it('asks again before the next change when the read after a change got no answer', async () => {
    let session: () => Promise<Response> = async () => Promise.reject(new TypeError('offline'))
    fetchMock.mockImplementation(async (path: string) => (path === '/api/v1/auth/session' ? session() : answer()))
    answer = () => new Response(null, { status: 204 })
    expect(await changePassword('old password 1', 'new password 2')).toEqual({ kind: 'changed' })
    expect(csrfToken()).toBe('old')
    session = async () => reply({ authenticated: true, user: { username: 'admin', role: 'admin' }, csrf_token: 'new' }, 200)
    await changePassword('new password 2', 'new password 3')
    const posts = fetchMock.mock.calls.filter(([p]) => p === '/api/v1/auth/password') as [string, RequestInit][]
    expect(posts.map(([, init]) => (init.headers as Record<string, string>)['X-CSRF-Token'])).toEqual(['old', 'new'])
    // Read once, then not again before each change.
    const reads = () => fetchMock.mock.calls.filter(([p]) => p === '/api/v1/auth/session').length
    const before = reads()
    answer = () => reply({ error: 'The hotspot is busy.' }, 503)
    await changePassword('a', 'b')
    expect(reads()).toBe(before)
  })
})

describe('the demo’s answer', () => {
  const send = (body: unknown) => demoResponse('POST', '/api/v1/auth/password', 0, typeof body === 'string' ? body : JSON.stringify(body))

  it('checks the new password as the hotspot does and takes it, signed in only', async () => {
    expect(send({ current_password: 'anything', new_password: 'a long new password' }).status).toBe(204)
    const short = send({ current_password: 'anything', new_password: 'short' })
    expect(short.status).toBe(422)
    expect(await short.json()).toEqual({ error: 'The password must be at least 12 characters long.' })
    expect(send('nonsense').status).toBe(400)
    setDemoAuth('signed-out')
    expect(send({ current_password: 'a', new_password: 'a long new password' }).status).toBe(401)
  })
})
