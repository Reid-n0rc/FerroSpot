import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openStatusStream, retryDelay, RETRY_MAX_MS, RETRY_MIN_MS } from './stream.ts'

/** EventSource double with a settable `readyState` (0 connecting, 1 open, 2 closed). */
class FakeEventSource {
  static all: FakeEventSource[] = []
  readonly listeners = new Map<string, ((ev: Event) => void)[]>()
  readyState = 0
  closed = false
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeEventSource.all.push(this)
  }
  addEventListener(type: string, fn: (ev: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
  }
  close() {
    this.closed = true
    this.readyState = 2
  }
  emit(type: string, data?: string) {
    const ev = data === undefined ? new Event(type) : new MessageEvent(type, { data })
    this.listeners.get(type)?.forEach((fn) => fn(ev))
  }
  /** The browser gave up: an error reply such as 502. */
  fail() {
    this.readyState = 2
    this.emit('error')
  }
}

const last = () => FakeEventSource.all[FakeEventSource.all.length - 1]
const handlers = () => ({ snapshot: vi.fn(), unreadable: vi.fn(), state: vi.fn() })
const GOOD = JSON.stringify({ connected: true, services: {}, last_heard: [] })

beforeEach(() => {
  FakeEventSource.all = []
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('retryDelay', () => {
  it('doubles from 1 s and stops at 15 s', () => {
    const none = () => 0
    expect([0, 1, 2, 3, 4, 5, 50].map((a) => retryDelay(a, none))).toEqual([
      1000, 2000, 4000, 8000, RETRY_MAX_MS, RETRY_MAX_MS, RETRY_MAX_MS,
    ])
  })

  it('takes up to 20 % off at random', () => {
    expect(retryDelay(0, () => 1)).toBe(RETRY_MIN_MS * 0.8)
    expect(retryDelay(10, () => 0.5)).toBe(RETRY_MAX_MS * 0.9)
  })
})

describe('openStatusStream', () => {
  it('passes heartbeats on, also unreadable ones (#187)', () => {
    const on = { ...handlers(), heartbeat: vi.fn() }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    openStatusStream('/s', on)
    const beat = { interval_ms: 5000, server_ms: 1, version: '0.1.0' }
    last()?.emit('heartbeat', JSON.stringify(beat))
    expect(on.heartbeat).toHaveBeenLastCalledWith(beat)
    last()?.emit('heartbeat', '{"interval_ms":-1}')
    expect(on.heartbeat).toHaveBeenLastCalledWith(undefined)
    expect(on.unreadable).not.toHaveBeenCalled()
    // Handlers without a heartbeat callback ignore them.
    openStatusStream('/t', handlers())
    last()?.emit('heartbeat', JSON.stringify(beat))
  })

  it('stall closes an open stream and reconnects with backoff; Try now can force it', () => {
    const on = handlers()
    const ctl = openStatusStream('/s', on)
    const first = last()!
    first.readyState = 1
    ctl.retryNow()
    expect(FakeEventSource.all).toHaveLength(1)
    ctl.stall()
    expect(first.closed).toBe(true)
    expect(on.state).toHaveBeenLastCalledWith('error')
    vi.advanceTimersByTime(999)
    expect(FakeEventSource.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeEventSource.all).toHaveLength(2)
    last()!.readyState = 1
    ctl.retryNow(true)
    expect(FakeEventSource.all).toHaveLength(3)
    ctl.close()
    ctl.stall()
    vi.advanceTimersByTime(60_000)
    expect(FakeEventSource.all).toHaveLength(3)
  })

  it('passes good frames on and reports unreadable ones', () => {
    const on = handlers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    openStatusStream('/s', on)
    const es = last()
    expect(es?.url).toBe('/s')
    es?.emit('open')
    expect(on.state).toHaveBeenCalledWith('open')
    es?.emit('status', GOOD)
    expect(on.snapshot).toHaveBeenCalledWith({ connected: true, services: {}, last_heard: [] })
    es?.emit('status', '{not json')
    es?.emit('status', JSON.stringify({ connected: 'yes', services: {}, last_heard: [] }))
    expect(on.unreadable).toHaveBeenCalledTimes(2)
    expect(on.snapshot).toHaveBeenCalledTimes(1)
  })

  it('leaves retrying to the browser while it is still trying', () => {
    const on = handlers()
    openStatusStream('/s', on)
    last()?.emit('error') // readyState 0: the browser reconnects by itself
    expect(on.state).toHaveBeenCalledWith('error')
    vi.advanceTimersByTime(60_000)
    expect(FakeEventSource.all).toHaveLength(1)
  })

  it('reconnects with growing delays after the browser gives up', () => {
    const on = handlers()
    openStatusStream('/s', on)
    last()?.fail()
    expect(FakeEventSource.all[0]?.closed).toBe(true)
    vi.advanceTimersByTime(999)
    expect(FakeEventSource.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeEventSource.all).toHaveLength(2)

    last()?.fail()
    vi.advanceTimersByTime(1999)
    expect(FakeEventSource.all).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(FakeEventSource.all).toHaveLength(3)

    // A second error event for the same source schedules nothing more.
    last()?.fail()
    last()?.emit('error')
    vi.advanceTimersByTime(4000)
    expect(FakeEventSource.all).toHaveLength(4)
  })

  it('starts the delays over once connected again', () => {
    const on = handlers()
    openStatusStream('/s', on)
    last()?.fail()
    vi.advanceTimersByTime(1000)
    last()?.fail()
    vi.advanceTimersByTime(2000)
    last()?.emit('open')
    last()?.fail()
    vi.advanceTimersByTime(1000)
    expect(FakeEventSource.all).toHaveLength(4)
  })

  it('also starts over after a good frame', () => {
    openStatusStream('/s', handlers())
    last()?.fail()
    vi.advanceTimersByTime(1000)
    last()?.emit('status', GOOD)
    last()?.fail()
    vi.advanceTimersByTime(1000)
    expect(FakeEventSource.all).toHaveLength(3)
  })

  it('closing stops the stream and any pending reconnect', () => {
    const stream = openStatusStream('/s', handlers())
    last()?.fail()
    stream.close()
    vi.advanceTimersByTime(60_000)
    expect(FakeEventSource.all).toHaveLength(1)

    const stream2 = openStatusStream('/s', handlers())
    const es = last()
    stream2.close()
    expect(es?.closed).toBe(true)
    es?.fail()
    vi.advanceTimersByTime(60_000)
    expect(FakeEventSource.all).toHaveLength(2)
  })

  it('retryNow skips the wait for a pending reconnect', () => {
    const on = handlers()
    const stream = openStatusStream('/s', on)
    last()?.fail()
    stream.retryNow()
    expect(FakeEventSource.all).toHaveLength(2)
    expect(on.state).toHaveBeenLastCalledWith('connecting')
    // The cancelled timer does not open a third source later.
    vi.advanceTimersByTime(60_000)
    expect(FakeEventSource.all).toHaveLength(2)
  })

  it('retryNow replaces a source the browser is still retrying', () => {
    const stream = openStatusStream('/s', handlers())
    const first = last()
    first?.emit('error') // still CONNECTING
    stream.retryNow()
    expect(first?.closed).toBe(true)
    expect(FakeEventSource.all).toHaveLength(2)
  })

  it('retryNow does nothing while open or after close', () => {
    const stream = openStatusStream('/s', handlers())
    const es = last()
    if (es) es.readyState = 1
    stream.retryNow()
    expect(FakeEventSource.all).toHaveLength(1)
    stream.close()
    stream.retryNow()
    expect(FakeEventSource.all).toHaveLength(1)
  })
})
