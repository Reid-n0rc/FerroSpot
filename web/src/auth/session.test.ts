import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  authState,
  checkSession,
  createAdmin,
  csrfToken,
  recheckSession,
  RECHECK_MS,
  resetAuth,
  sessionEnded,
  signIn,
  signOut,
  stateFrom,
} from './session.ts'

const SIGNED_IN = { authenticated: true, user: { username: 'admin', role: 'admin' }, csrf_token: 'tok' }

function reply(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  resetAuth()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('stateFrom', () => {
  it('reads every reply the server sends', () => {
    expect(stateFrom(SIGNED_IN)).toEqual({
      status: 'signed-in',
      user: { username: 'admin', role: 'admin' },
      csrf: 'tok',
    })
    expect(stateFrom({ authenticated: true, user: { username: 'a' }, csrf_token: 't' })).toEqual({
      status: 'signed-in',
      user: { username: 'a', role: '' },
      csrf: 't',
    })
    expect(stateFrom({ authenticated: false, setup_required: true })).toEqual({ status: 'setup' })
    expect(stateFrom({ authenticated: false, setup_required: false })).toEqual({ status: 'signed-out' })
    expect(stateFrom({ authenticated: true })).toBeUndefined()
    expect(stateFrom({ authenticated: true, user: { username: 'a' } })).toBeUndefined()
    expect(stateFrom({})).toBeUndefined()
  })
})

describe('checkSession', () => {
  it('sets the state from the server', async () => {
    fetchMock.mockResolvedValueOnce(reply(SIGNED_IN))
    await checkSession()
    expect(authState().status).toBe('signed-in')
    expect(csrfToken()).toBe('tok')
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/session', expect.anything())
  })

  it('is unreachable on errors, bad replies and no answer', async () => {
    for (const r of [reply({}, 500), reply({ nonsense: 1 }), new Response('not json')]) {
      resetAuth()
      fetchMock.mockResolvedValueOnce(r)
      await checkSession()
      expect(authState()).toEqual({ status: 'unreachable' })
      expect(csrfToken()).toBeUndefined()
    }
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    await checkSession()
    expect(authState()).toEqual({ status: 'unreachable' })
  })
})

describe('signing in and out', () => {
  it('signs in, and reports wrong passwords and rate limits', async () => {
    fetchMock.mockResolvedValueOnce(reply({ error: 'Wrong user name or password.' }, 401))
    expect(await signIn('admin', 'x')).toBe('Wrong user name or password.')
    expect(authState().status).toBe('checking')

    fetchMock.mockResolvedValueOnce(reply({ error: 'slow down' }, 429))
    expect(await signIn('admin', 'x')).toMatch(/^Too many failed attempts/)

    fetchMock.mockResolvedValueOnce(reply(undefined, 500))
    expect(await signIn('admin', 'x')).toBe('Sign-in failed (HTTP 500).')

    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    expect(await signIn('admin', 'x')).toMatch(/did not answer/)

    fetchMock.mockResolvedValueOnce(reply({ authenticated: true }))
    expect(await signIn('admin', 'x')).toMatch(/could not read/)

    fetchMock.mockResolvedValueOnce(reply(SIGNED_IN))
    expect(await signIn('admin', 'pw')).toBeUndefined()
    expect(authState().status).toBe('signed-in')
    const [url, init] = fetchMock.mock.lastCall as [string, RequestInit]
    expect(url).toBe('/api/v1/auth/login')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ username: 'admin', password: 'pw' })
  })

  it('switches to the right page on a conflict', async () => {
    fetchMock.mockResolvedValueOnce(reply({ error: 'no admin yet', setup_required: true }, 409))
    expect(await signIn('admin', 'x')).toBe('no admin yet')
    expect(authState()).toEqual({ status: 'setup' })
    fetchMock.mockResolvedValueOnce(reply({ error: 'An admin account already exists.' }, 409))
    expect(await createAdmin('C', 'admin', 'pw')).toBe('An admin account already exists.')
    expect(authState()).toEqual({ status: 'signed-out' })
  })

  it('creates the admin with the setup code', async () => {
    fetchMock.mockResolvedValueOnce(reply(SIGNED_IN, 201))
    expect(await createAdmin('7Q4K-M2XD', 'admin', 'a long password')).toBeUndefined()
    const [url, init] = fetchMock.mock.lastCall as [string, RequestInit]
    expect(url).toBe('/api/v1/auth/setup')
    expect(JSON.parse(init.body as string)).toEqual({
      setup_code: '7Q4K-M2XD',
      username: 'admin',
      password: 'a long password',
    })
  })

  it('signs out with the CSRF token, also when the server is gone', async () => {
    resetAuth({ status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' })
    fetchMock.mockResolvedValueOnce(reply(undefined, 204))
    await signOut()
    const [url, init] = fetchMock.mock.lastCall as [string, RequestInit]
    expect(url).toBe('/api/v1/auth/logout')
    expect(init.headers).toEqual({ 'X-CSRF-Token': 'tok' })
    expect(authState()).toEqual({ status: 'signed-out' })

    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    await signOut()
    expect((fetchMock.mock.lastCall as [string, RequestInit])[1].headers).toEqual({})
    expect(authState()).toEqual({ status: 'signed-out' })
  })
})

describe('a session that ends', () => {
  it('shows the sign-in page as expired, once', () => {
    sessionEnded()
    expect(authState().status).toBe('checking')
    resetAuth({ status: 'signed-in', user: { username: 'a', role: 'admin' }, csrf: 't' })
    sessionEnded()
    expect(authState()).toEqual({ status: 'signed-out', expired: true })
    resetAuth({ status: 'signed-in', user: { username: 'a', role: 'admin' }, csrf: 't' })
    sessionEnded(true)
    expect(authState()).toEqual({ status: 'setup' })
  })

  it('rechecks at most every few seconds, and only acts on a signed-out reply', async () => {
    await recheckSession(100_000)
    expect(fetchMock).not.toHaveBeenCalled()

    resetAuth({ status: 'signed-in', user: { username: 'a', role: 'admin' }, csrf: 't' })
    fetchMock.mockResolvedValue(reply(SIGNED_IN))
    await recheckSession(100_000)
    await recheckSession(100_000 + RECHECK_MS - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(authState().status).toBe('signed-in')

    fetchMock.mockResolvedValueOnce(reply({}, 502))
    await recheckSession(200_000)
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    await recheckSession(300_000)
    fetchMock.mockResolvedValueOnce(reply({ nonsense: true }))
    await recheckSession(400_000)
    expect(authState().status).toBe('signed-in')

    fetchMock.mockResolvedValueOnce(reply({ authenticated: false, setup_required: false }))
    await recheckSession(500_000)
    expect(authState()).toEqual({ status: 'signed-out', expired: true })
  })
})
