import { afterEach, describe, expect, it, vi } from 'vitest'
import { isReachable, reportContact } from './contact.ts'
import {
  getConfigStatus,
  getHealth,
  getServices,
  REQUEST_TIMEOUT_MS,
  TIMEOUT_MESSAGE,
  UNREADABLE_MESSAGE,
} from './api.ts'

/** A fetch that answers `respond()`, or never answers but honours aborts. */
function stubFetch(respond?: () => Response) {
  const fn = vi.fn(
    (_path: string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init?.signal
        const abort = () => reject(new DOMException('The operation was aborted.', 'AbortError'))
        if (signal?.aborted) return abort()
        signal?.addEventListener('abort', abort)
        if (respond) resolve(respond())
      }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('api', () => {
  it('returns the decoded reply', async () => {
    const fetch = stubFetch(json({ status: 'ok', version: '0.1.0', extra: true }))
    await expect(getHealth()).resolves.toEqual({ status: 'ok', version: '0.1.0' })
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/health',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    )
    stubFetch(json({ present: true, valid: false, error: 'a\nb' }))
    await expect(getConfigStatus()).resolves.toEqual({ present: true, valid: false, error: 'a b' })
  })

  it('decodes the services reply (#115)', async () => {
    const fetch = stubFetch(
      json({ services: [{ name: 'mosquitto', state: 'running', for_secs: 5, pid: 1 }] }),
    )
    await expect(getServices()).resolves.toEqual({
      services: [{ name: 'mosquitto', state: 'running', for_secs: 5 }],
    })
    expect(fetch).toHaveBeenCalledWith('/api/v1/services', expect.anything())
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubFetch(json({ services: [{ name: 'mosquitto', state: 'up' }] }))
    await expect(getServices()).rejects.toThrow(UNREADABLE_MESSAGE)
    expect(warn).toHaveBeenCalledWith('/api/v1/services: unreadable reply', expect.anything())
  })

  it('says a failed reply in plain words and logs its status (#339)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubFetch(json('nope', 500))
    await expect(getHealth()).rejects.toThrow(/^The hotspot ran into a problem answering\. Try again/)
    expect(warn).toHaveBeenCalledWith('/api/v1/health: HTTP 500')
    stubFetch(json('nope', 503))
    await expect(getHealth()).rejects.toThrow('The hotspot is starting up or shutting down. Wait a minute')
    stubFetch(json('nope', 404))
    await expect(getHealth()).rejects.toThrow("The hotspot doesn't offer this yet. Update FerroSpot")
    stubFetch(json('nope', 403))
    await expect(getHealth()).rejects.toThrow('This needs another account.')
  })

  it.each([
    ['a reply of the wrong shape', json({ status: 1, version: '0.1.0' })],
    ['a reply that is not JSON', () => new Response('<html>', { status: 200 })],
  ])('says in plain words when it gets %s', async (_, respond) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubFetch(respond)
    await expect(getHealth()).rejects.toThrow(UNREADABLE_MESSAGE)
    expect(warn).toHaveBeenCalledWith('/api/v1/health: unreadable reply', expect.anything())
  })

  it('gives up after REQUEST_TIMEOUT_MS with a plain message', async () => {
    vi.useFakeTimers()
    stubFetch()
    const result = expect(getHealth()).rejects.toThrow(TIMEOUT_MESSAGE)
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    await result
    expect(vi.getTimerCount()).toBe(0)
  })

  it('passes the caller’s abort through, not as a timeout', async () => {
    vi.useFakeTimers()
    stubFetch()
    const ctrl = new AbortController()
    const result = expect(getHealth(ctrl.signal)).rejects.toThrow('aborted')
    ctrl.abort()
    await result
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not start a request the caller already aborted', async () => {
    stubFetch(json({ status: 'ok', version: '1' }))
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(getHealth(ctrl.signal)).rejects.toThrow('aborted')
  })

  it('reports an abort while reading the body as an abort', async () => {
    const ctrl = new AbortController()
    stubFetch(() => {
      const res = new Response('{}')
      vi.spyOn(res, 'json').mockImplementation(() => {
        ctrl.abort()
        return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'))
      })
      return res
    })
    await expect(getHealth(ctrl.signal)).rejects.toThrow('aborted')
  })

  describe('reports whether the hotspot answered (#111)', () => {
    it.each([
      ['an answer', json({ status: 'ok', version: '1' }), true],
      ['an HTTP error from the Pi itself', json('x', 500), true],
      ['a 502 from a proxy', json('x', 502), false],
      ['a 504 from a proxy', json('x', 504), false],
    ])('%s', async (_, respond, reachable) => {
      reportContact(!reachable)
      stubFetch(respond)
      await getHealth().catch(() => {})
      expect(isReachable()).toBe(reachable)
    })

    it('no answer at all', async () => {
      reportContact(true)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))))
      // The browser's words go to the console; the page gets a next step.
      await expect(getHealth()).rejects.toThrow(
        'The hotspot did not answer. Check it is powered and on the network, then try again.',
      )
      expect(warn).toHaveBeenCalledWith('/api/v1/health: no answer', expect.any(TypeError))
      expect(isReachable()).toBe(false)
    })

    it('a timeout', async () => {
      reportContact(true)
      vi.useFakeTimers()
      stubFetch()
      const result = expect(getHealth()).rejects.toThrow(TIMEOUT_MESSAGE)
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
      await result
      expect(isReachable()).toBe(false)
    })

    it('not when the caller aborts', async () => {
      reportContact(true)
      stubFetch()
      const ctrl = new AbortController()
      const result = expect(getHealth(ctrl.signal)).rejects.toThrow('aborted')
      ctrl.abort()
      await result
      expect(isReachable()).toBe(true)
    })

    it('not for an error that is not about the network', async () => {
      reportContact(true)
      vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('something else'))))
      await expect(getHealth()).rejects.toThrow('something else')
      expect(isReachable()).toBe(true)
    })
  })
})
