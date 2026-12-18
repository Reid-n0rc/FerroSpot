// Dashboard behaviour added with the tile kit (#34): skeletons while the feed
// loads and one error boundary per tile. The rest is covered by App.test.tsx.
import { act, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.tsx'

class FakeEventSource {
  static last: FakeEventSource | undefined
  readonly listeners = new Map<string, ((ev: Event) => void)[]>()
  constructor() {
    FakeEventSource.last = this
  }
  addEventListener(type: string, fn: (ev: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
  }
  close() {}
  emit(type: string, data?: unknown) {
    const ev =
      data === undefined ? new Event(type) : new MessageEvent(type, { data: JSON.stringify(data) })
    act(() => this.listeners.get(type)?.forEach((fn) => fn(ev)))
  }
}

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('not found', { status: 404 }))),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  FakeEventSource.last = undefined
})

const heard = () => screen.getByRole('region', { name: 'Last heard' })

describe('Last heard tile', () => {
  it('shows a skeleton until the first snapshot, then the calls', () => {
    render(<App />)
    expect(heard()).toHaveAttribute('aria-busy', 'true')
    expect(within(heard()).getByText('Loading…')).toBeInTheDocument()
    FakeEventSource.last?.emit('status', { connected: true, services: {}, last_heard: [] })
    expect(heard()).not.toHaveAttribute('aria-busy')
    expect(within(heard()).queryByTestId('skeleton')).toBeNull()
    expect(within(heard()).getByText('No radio activity yet.')).toBeInTheDocument()
  })

  it('says what happens next when the feed fails before any snapshot', () => {
    render(<App />)
    FakeEventSource.last?.emit('error')
    expect(heard()).not.toHaveAttribute('aria-busy')
    expect(
      within(heard()).getByText('Radio activity shows here once the live feed reconnects.'),
    ).toBeInTheDocument()
  })

  it('keeps the last snapshot on screen when the feed drops later', () => {
    render(<App />)
    FakeEventSource.last?.emit('status', { connected: true, services: {}, last_heard: [] })
    FakeEventSource.last?.emit('error')
    expect(within(heard()).getByText('No radio activity yet.')).toBeInTheDocument()
  })
})

describe('per-tile error boundaries', () => {
  it('a malformed snapshot takes down only the tile that cannot show it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<App />)
    // `last_heard` should be an array; the feed passes it through unchecked.
    FakeEventSource.last?.emit('status', {
      connected: true,
      mode: 'DMR',
      services: {},
      last_heard: 'oops',
    })
    const failed = screen.getByTestId('tile-error')
    expect(failed).toBe(heard())
    expect(failed).toHaveClass('wide')
    expect(within(screen.getByTestId('mode')).getByText('DMR')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Services' })).toBeInTheDocument()
    expect(screen.getByTestId('system')).toBeInTheDocument()
  })

  it('a failed tile comes back on its own with the next good snapshot', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<App />)
    const es = FakeEventSource.last
    es?.emit('status', { connected: true, services: {}, last_heard: 'oops' })
    expect(screen.getByTestId('tile-error')).toBe(heard())
    es?.emit('status', { connected: true, services: {}, last_heard: [] })
    expect(screen.queryByTestId('tile-error')).toBeNull()
    expect(within(heard()).getByText('No radio activity yet.')).toBeInTheDocument()
  })
})
