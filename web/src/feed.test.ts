import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStatusFeed } from './connection.ts'
import { STREAM_URL } from './feed.ts'

/** Minimal EventSource stand-in (jsdom has none). */
class FakeEventSource {
  static last: FakeEventSource | undefined
  readonly listeners = new Map<string, ((ev: Event) => void)[]>()
  closed = false
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeEventSource.last = this
  }
  addEventListener(type: string, fn: (ev: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
  }
  close() {
    this.closed = true
  }
  emit(type: string, data?: string) {
    const ev = data === undefined ? new Event(type) : new MessageEvent(type, { data })
    act(() => this.listeners.get(type)?.forEach((fn) => fn(ev)))
  }
}

const source = () => FakeEventSource.last as FakeEventSource

describe('useStatusFeed', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('tracks the stream state and keeps the last good snapshot', () => {
    const { result, unmount } = renderHook(() => useStatusFeed())
    expect(source().url).toBe(STREAM_URL)
    expect(result.current).toEqual({ stream: 'connecting' })

    source().emit('open')
    expect(result.current.stream).toBe('open')

    const good = { connected: true, services: {}, last_heard: [] }
    source().emit('status', JSON.stringify(good))
    expect(result.current.snapshot).toEqual(good)

    // A malformed event keeps the last good snapshot and is flagged (#62).
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    source().emit('status', '{not json')
    expect(result.current).toEqual({ stream: 'open', snapshot: good, unreadable: true })
    source().emit('status', JSON.stringify({ ...good, last_heard: 'oops' }))
    expect(result.current.snapshot).toEqual(good)

    source().emit('error')
    expect(result.current).toEqual({ stream: 'error', snapshot: good, unreadable: true })

    unmount()
    expect(source().closed).toBe(true)
  })
})
