// Dashboard behaviour added with the tile kit (#34): skeletons while the feed
// loads and one error boundary per tile. The rest is covered by App.test.tsx.
import { act, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.tsx'

// A tile that crashes while drawing: the feed's decoders stop bad data before
// it reaches a tile (#62), so a component that throws stands in for a bug.
vi.mock('../tiles/Callsign.tsx', async (importOriginal) => {
  const { default: Real } = await importOriginal<typeof import('../tiles/Callsign.tsx')>()
  return {
    default: (props: { callsign: string; id?: number }) => {
      if (props.callsign === 'BOOM') throw new Error('tile bug')
      return <Real {...props} />
    },
  }
})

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
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<App />)
    const call = {
      mode: 'DMR',
      source: 'rf',
      from: 'BOOM',
      to: 'TG 91',
      started: '2026-12-16T16:40:00.000Z',
      state: 'end',
    }
    FakeEventSource.last?.emit('status', {
      connected: true,
      mode: 'DMR',
      services: {},
      last_heard: [call],
    })
    const failed = screen.getByTestId('tile-error')
    expect(failed).toBe(heard())
    expect(failed).toHaveClass('wide')
    expect(within(screen.getByTestId('mode')).getByText('DMR')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Services' })).toBeInTheDocument()
    expect(screen.getByTestId('system')).toBeInTheDocument()

    // Other callsigns still draw through the real component.
    FakeEventSource.last?.emit('status', {
      connected: true,
      mode: 'DMR',
      services: {},
      last_heard: [{ ...call, from: 'N0CALL' }],
    })
    expect(within(screen.getByTestId('last-heard')).getByText('N0CALL')).toBeInTheDocument()
    FakeEventSource.last?.emit('status', {
      connected: true,
      mode: 'DMR',
      services: {},
      last_heard: [call],
    })
    expect(screen.getByTestId('tile-error')).toBe(heard())

    // Data of the wrong shape no longer reaches a tile: the decoder rejects
    // the frame, the last good snapshot stays and the Live feed row says so.
    FakeEventSource.last?.emit('status', { connected: true, services: {}, last_heard: 'oops' })
    expect(within(screen.getByTestId('feed')).getByText('Unreadable update')).toBeInTheDocument()
    expect(screen.getAllByTestId('tile-error')).toHaveLength(1)
  })

  it('a failed tile comes back on its own with the next good snapshot', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<App />)
    const es = FakeEventSource.last
    const call = {
      mode: 'DMR',
      source: 'rf',
      from: 'BOOM',
      to: 'TG 91',
      started: '2026-12-16T16:40:00.000Z',
      state: 'end',
    }
    es?.emit('status', { connected: true, services: {}, last_heard: [call] })
    expect(screen.getByTestId('tile-error')).toBe(heard())
    es?.emit('status', { connected: true, services: {}, last_heard: [] })
    expect(screen.queryByTestId('tile-error')).toBeNull()
    expect(within(heard()).getByText('No radio activity yet.')).toBeInTheDocument()
  })
})
