import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOG_STREAM_URL, openLogStream } from './stream.ts'

/** EventSource double the test drives. */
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
  emit(type: string, data?: unknown) {
    const ev = data === undefined ? new Event(type) : new MessageEvent(type, { data: typeof data === 'string' ? data : JSON.stringify(data) })
    this.listeners.get(type)?.forEach((fn) => fn(ev))
  }
  static last(): FakeEventSource {
    return FakeEventSource.all[FakeEventSource.all.length - 1]!
  }
}

const LINE = { t: 1, service: 'dmr-gateway', level: 'warning', message: 'Login failed' }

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

describe('openLogStream', () => {
  it('asks for the log topic and passes the history and new lines on', () => {
    const on = { history: vi.fn(), line: vi.fn(), state: vi.fn() }
    openLogStream(on)
    const es = FakeEventSource.last()
    expect(es.url).toBe(LOG_STREAM_URL)
    expect(LOG_STREAM_URL).toBe('/api/v1/stream?topics=log')
    expect(on.state).toHaveBeenLastCalledWith('connecting')
    es.emit('snapshot', { status: {}, logs: [LINE, { bad: true }] })
    expect(on.history).toHaveBeenCalledWith([LINE])
    expect(on.state).toHaveBeenLastCalledWith('open')
    es.emit('log', LINE)
    es.emit('log', { nope: 1 })
    es.emit('log', 'not json')
    expect(on.line).toHaveBeenCalledTimes(1)
    // A snapshot that can't be read is an empty history, not a crash.
    es.emit('snapshot', '{')
    expect(on.history).toHaveBeenLastCalledWith([])
  })

  it('opens a new stream after an error, so the history comes again', () => {
    const on = { history: vi.fn(), line: vi.fn(), state: vi.fn() }
    const stream = openLogStream(on)
    const first = FakeEventSource.last()
    first.emit('error')
    expect(first.closed).toBe(true)
    expect(on.state).toHaveBeenLastCalledWith('error')
    // Events from the old source no longer count.
    first.emit('log', LINE)
    first.emit('snapshot', { logs: [LINE] })
    first.emit('error')
    expect(on.line).not.toHaveBeenCalled()
    expect(on.history).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(FakeEventSource.all).toHaveLength(2)
    // Backoff grows until a snapshot arrives.
    FakeEventSource.last().emit('error')
    vi.advanceTimersByTime(1999)
    expect(FakeEventSource.all).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(FakeEventSource.all).toHaveLength(3)
    stream.close()
    expect(FakeEventSource.last().closed).toBe(true)
    // Closed: an error no longer reconnects.
    FakeEventSource.last().emit('error')
    vi.advanceTimersByTime(60_000)
    expect(FakeEventSource.all).toHaveLength(3)
  })
})
