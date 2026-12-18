import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getServices,
  parseServices,
  serviceStatus,
  SERVICES_REFRESH_MS,
  useServiceRuns,
  type ServiceRun,
} from './services.ts'

const NOW = Date.parse('2026-12-17T12:00:00Z')
const LAST = new Date(NOW - 12_000).toISOString()

describe('parseServices', () => {
  it('keeps valid entries and turns for_secs into a time', () => {
    expect(
      parseServices(
        {
          services: [
            { name: 'mosquitto', state: 'running', for_secs: 300 },
            { name: 'mmdvm-host', state: 'waiting_for_config' },
          ],
        },
        NOW,
      ),
    ).toEqual([
      { name: 'mosquitto', state: 'running', since: NOW - 300_000 },
      { name: 'mmdvm-host', state: 'waiting_for_config' },
    ])
  })

  it('drops malformed bodies and entries without throwing', () => {
    expect(parseServices(null, NOW)).toEqual([])
    expect(parseServices('x', NOW)).toEqual([])
    expect(parseServices({ services: 'x' }, NOW)).toEqual([])
    expect(
      parseServices(
        {
          services: [
            null,
            { name: 1, state: 'running' },
            { name: 'a', state: 'exploded' },
            { name: 'b', state: 'stopped', for_secs: -1 },
            { name: 'c', state: 'stopped', for_secs: 'soon' },
          ],
        },
        NOW,
      ),
    ).toEqual([
      { name: 'b', state: 'stopped' },
      { name: 'c', state: 'stopped' },
    ])
  })
})

describe('serviceStatus', () => {
  const run = (state: ServiceRun['state'], secs?: number): ServiceRun => ({
    name: 'x',
    state,
    ...(secs === undefined ? {} : { since: NOW - secs * 1000 }),
  })

  it('shows the supervisor state first, the last message as detail', () => {
    expect(serviceStatus(run('running', 300), LAST, NOW)).toEqual({
      tone: 'ok',
      text: 'Running',
      detail: 'Up 5 min · Last message 12 s ago',
    })
    // Running and idle: the case #115 is about.
    expect(serviceStatus(run('running', 0), undefined, NOW)).toEqual({
      tone: 'ok',
      text: 'Running',
      detail: 'Up 1 s · No messages yet',
    })
    expect(serviceStatus(run('running'), undefined, NOW).detail).toBe('No messages yet')
    expect(serviceStatus(run('running', 7200), undefined, NOW, false)).toEqual({
      tone: 'ok',
      text: 'Running',
      detail: 'Up 2 h',
    })
    expect(serviceStatus(run('running'), undefined, NOW, false).detail).toBeUndefined()
  })

  it('names every other state in words', () => {
    const text = (s: ServiceRun['state']) => {
      const st = serviceStatus(run(s, 3), undefined, NOW)
      return [st.tone, st.text, st.detail]
    }
    expect(text('starting')).toEqual(['pending', 'Starting', 'No messages yet'])
    expect(text('waiting_for_config')).toEqual([
      'warn',
      'Waiting for setup',
      'Starts when you save a configuration',
    ])
    expect(text('off')).toEqual(['ok', 'Off', 'Turned off in your configuration'])
    expect(text('restarting')).toEqual(['pending', 'Restarting', 'Starting again in a moment'])
    expect(text('stopping')).toEqual(['pending', 'Stopping', undefined])
    expect(text('stopped')).toEqual([
      'error',
      'Stopped',
      'Not running. Restart the FerroSpot container to start it again',
    ])
  })

  it('falls back to the feed when the state is unknown', () => {
    expect(serviceStatus(undefined, LAST, NOW)).toEqual({
      tone: 'ok',
      text: 'Reporting',
      detail: 'Last message 12 s ago',
    })
    expect(serviceStatus(run('unknown'), undefined, NOW)).toEqual({
      tone: 'pending',
      text: 'No messages yet',
    })
    expect(serviceStatus(run('unknown'), undefined, NOW, false)).toEqual({
      tone: 'pending',
      text: 'Unknown',
    })
  })
})

describe('getServices and useServiceRuns', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  /** Let pending fetches settle (timeouts stay real; only intervals are faked). */
  const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)))

  it('rejects on HTTP errors', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 503 }))))
    await expect(getServices()).rejects.toThrow('/api/v1/services: HTTP 503')
  })

  it('polls while visible, skips while hidden, clears on failure', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const fetchMock = vi.fn(() => ok({ services: [{ name: 'mosquitto', state: 'running' }] }))
    vi.stubGlobal('fetch', fetchMock)
    const { result, unmount } = renderHook(() => useServiceRuns())
    expect(result.current).toEqual([])
    await flush()
    expect(result.current).toEqual([{ name: 'mosquitto', state: 'running' }])
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Hidden tab: no requests.
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => vi.advanceTimersByTime(SERVICES_REFRESH_MS))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    hidden.mockReturnValue('visible')

    // Visible again, and the backend fails: the stale state goes.
    fetchMock.mockImplementation(() => Promise.resolve(new Response('', { status: 500 })))
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await flush()
    expect(result.current).toEqual([])

    act(() => vi.advanceTimersByTime(SERVICES_REFRESH_MS))
    expect(fetchMock).toHaveBeenCalledTimes(3)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(fetchMock).toHaveBeenCalledTimes(4)
    unmount()
    act(() => vi.advanceTimersByTime(SERVICES_REFRESH_MS * 2))
    expect(fetchMock).toHaveBeenCalledTimes(4)
    hidden.mockRestore()
  })
})
