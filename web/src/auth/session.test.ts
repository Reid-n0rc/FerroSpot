import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  authState,
  checkSession,
  createAdmin,
  csrfToken,
  LOGIN_PATH,
  loginUrl,
  nextPath,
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
    // The anonymous view (decision 53): a viewer, unless setup comes first.
    expect(stateFrom({ authenticated: false, setup_required: false, anonymous_view: true })).toEqual({
      status: 'viewer',
    })
    expect(stateFrom({ authenticated: false, setup_required: true, anonymous_view: true })).toEqual({
      status: 'setup',
    })
    expect(stateFrom({ authenticated: false, anonymous_view: 'yes' })).toEqual({ status: 'signed-out' })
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
    expect(await signIn('admin', 'x')).toBe('Wrong user name or password. Check both, then try again.')
    expect(authState().status).toBe('checking')

    fetchMock.mockResolvedValueOnce(reply({ error: 'slow down' }, 429))
    expect(await signIn('admin', 'x')).toMatch(/^Too many failed attempts/)

    fetchMock.mockResolvedValueOnce(reply(undefined, 500))
    expect(await signIn('admin', 'x')).toMatch(/^The hotspot ran into a problem/)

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
    const noAdmin = 'There is no admin account yet. Create it with the setup code from the container log.'
    fetchMock.mockResolvedValueOnce(reply({ error: noAdmin, setup_required: true }, 409))
    expect(await signIn('admin', 'x')).toBe(noAdmin)
    expect(authState()).toEqual({ status: 'setup' })
    fetchMock.mockResolvedValueOnce(reply({ error: 'An admin account already exists. Sign in instead.' }, 409))
    expect(await createAdmin('C', 'admin', 'pw')).toBe('An admin account already exists. Sign in instead.')
    expect(authState()).toEqual({ status: 'signed-out' })
  })

  it('words the setup form\'s refusals with a next step (#108)', async () => {
    // A rule the server states without a step gets one.
    fetchMock.mockResolvedValueOnce(reply({ error: 'The password must be at least 12 characters long.' }, 422))
    expect(await createAdmin('C', 'admin', 'pw')).toBe(
      'The password must be at least 12 characters long. Correct it, then try again.',
    )
    // The server's own step is kept.
    const wrongCode = 'That setup code is wrong or has expired. Use the newest "Setup code" line in the container log.'
    fetchMock.mockResolvedValueOnce(reply({ error: wrongCode }, 403))
    expect(await createAdmin('C', 'admin', 'a long password')).toBe(wrongCode)
    // Technical words never reach the page.
    fetchMock.mockResolvedValueOnce(reply({ error: 'internal server error' }, 500))
    expect(await createAdmin('C', 'admin', 'a long password')).toMatch(/^The hotspot ran into a problem answering/)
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
    fetchMock.mockResolvedValueOnce(reply({ authenticated: false, setup_required: false }))
    await signOut()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/auth/logout')
    expect(init.headers).toEqual({ 'X-CSRF-Token': 'tok' })
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/v1/auth/session')
    expect(authState()).toEqual({ status: 'signed-out' })

    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    await signOut()
    expect((fetchMock.mock.calls[2] as [string, RequestInit])[1].headers).toEqual({})
    expect(authState()).toEqual({ status: 'signed-out' })
  })

  it('stays on the read-only dashboard after signing out while the anonymous view is on', async () => {
    resetAuth({ status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' })
    fetchMock.mockResolvedValueOnce(reply(undefined, 204))
    fetchMock.mockResolvedValueOnce(reply({ authenticated: false, setup_required: false, anonymous_view: true }))
    await signOut()
    expect(authState()).toEqual({ status: 'viewer' })

    // An answer the page can't use leaves the sign-in page.
    resetAuth({ status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' })
    fetchMock.mockResolvedValueOnce(reply(undefined, 204))
    fetchMock.mockResolvedValueOnce(reply({}, 500))
    await signOut()
    expect(authState()).toEqual({ status: 'signed-out' })
  })
})

describe('the sign-in page and back (decision 53)', () => {
  it('carries the page to come back to', () => {
    expect(loginUrl('/')).toBe(LOGIN_PATH)
    expect(loginUrl('/settings/radio?x=1')).toBe('/login?next=%2Fsettings%2Fradio%3Fx%3D1')
    expect(nextPath('?next=%2Fsettings%2Fradio%3Fx%3D1')).toBe('/settings/radio?x=1')
  })

  it('goes back only to a page on this site', () => {
    for (const bad of ['', '?next=', '?next=https%3A%2F%2Fevil', '?next=%2F%2Fevil', '?next=%2F%5Cevil', '?next=%2Flogin', '?next=%2Flogin%3Fnext%3D%2F']) {
      expect(nextPath(bad), bad).toBe('/')
    }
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

  it('takes a viewer to the sign-in page when the anonymous view goes off', () => {
    resetAuth({ status: 'viewer' })
    sessionEnded()
    expect(authState()).toEqual({ status: 'signed-out' })
    resetAuth({ status: 'viewer' })
    sessionEnded(true)
    expect(authState()).toEqual({ status: 'setup' })
  })

  it('rechecks for a viewer too: off, or signed in in another tab', async () => {
    resetAuth({ status: 'viewer' })
    fetchMock.mockResolvedValueOnce(reply({ authenticated: false, anonymous_view: true }))
    await recheckSession(1_000_000)
    expect(authState()).toEqual({ status: 'viewer' })
    fetchMock.mockResolvedValueOnce(reply(SIGNED_IN))
    await recheckSession(2_000_000)
    expect(authState().status).toBe('signed-in')
    resetAuth({ status: 'viewer' })
    fetchMock.mockResolvedValueOnce(reply({ authenticated: false, anonymous_view: false }))
    await recheckSession(3_000_000)
    expect(authState()).toEqual({ status: 'signed-out' })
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

  it('takes the new token when the password was changed in another tab (#701)', async () => {
    const before = { status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' } as const
    resetAuth(before)
    fetchMock.mockResolvedValueOnce(reply(SIGNED_IN))
    await recheckSession(100_000)
    expect(authState()).toBe(before)
    fetchMock.mockResolvedValueOnce(reply({ ...SIGNED_IN, csrf_token: 'tok2' }))
    await recheckSession(200_000)
    expect(csrfToken()).toBe('tok2')
    expect(authState().status).toBe('signed-in')
  })
})
