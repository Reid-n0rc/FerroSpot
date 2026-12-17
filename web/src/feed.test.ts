import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STREAM_URL, useNow, useStatusFeed } from './feed.ts'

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

    // A malformed event is ignored rather than white-screening the UI.
    source().emit('status', '{not json')
    expect(result.current.snapshot).toEqual(good)

    source().emit('error')
    expect(result.current).toEqual({ stream: 'error', snapshot: good })

    unmount()
    expect(source().closed).toBe(true)
  })
})

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('ticks at the requested interval and stops on unmount', () => {
    vi.setSystemTime(1_000_000)
    const { result, unmount } = renderHook(() => useNow(500))
    expect(result.current).toBe(1_000_000)
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(result.current).toBe(1_000_500)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
