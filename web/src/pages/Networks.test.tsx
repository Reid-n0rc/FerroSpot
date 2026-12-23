// Networks page (#241): each mode's links, and the link control when signed in.
import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuth } from '../auth/session.ts'
import type { Snapshot } from '../feed.ts'
import { resetLinks } from '../links/store.ts'
import { ROUTES } from '../routes.ts'
import Networks from './Networks.tsx'

const conn = vi.hoisted(() => ({ snapshot: undefined as Partial<Snapshot> | undefined }))
vi.mock('../connection.ts', () => ({
  feedSlice: (...keys: string[]) => keys,
  useFeedSlice: () => ({ stream: 'open', snapshot: conn.snapshot }),
}))

const route = ROUTES.find((r) => r.id === 'networks')!

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ providers: [] }), { status: 200 })))
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  resetAuth()
  resetLinks()
})

describe('Networks page', () => {
  it('shows an M17 hotspot its reflector, read only, and nothing for a hotspot without M17 (#275)', () => {
    window.history.replaceState(null, '', '/networks')
    resetAuth({ status: 'signed-in', user: { username: 'a', role: 'admin' }, csrf: 't' })
    conn.snapshot = {
      services: { 'm17-gateway': '2026-12-20T20:00:00Z' },
      modes: { DMR: { enabled: false }, YSF: { enabled: false }, M17: { enabled: true, supported: true } },
      m17_gateway: { action: 'linking', reason: 'established', reflector: 'M17-M17', module: 'C', since: '2026-12-20T19:50:00Z' },
      last_heard: [],
    }
    const { unmount } = render(<Networks route={route} />)
    const m17 = screen.getByRole('region', { name: 'M17' })
    expect(within(m17).getByTestId('networks-row-m17')).toHaveTextContent('Linked to M17-M17 C')
    expect(within(m17).queryByRole('button')).toBeNull()
    expect(within(m17).queryByRole('textbox')).toBeNull()
    // An M17 radio runs nothing else: no DMR or YSF section telling the
    // operator to turn on a mode it can't run.
    expect(screen.queryByRole('region', { name: 'DMR' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'YSF' })).toBeNull()
    expect(screen.queryByText(/Turn it on in Settings/)).toBeNull()
    unmount()
    conn.snapshot = { ...conn.snapshot, modes: { DMR: { enabled: true }, YSF: { enabled: true } }, m17_gateway: undefined }
    render(<Networks route={route} />)
    expect(screen.queryByRole('region', { name: 'M17' })).toBeNull()
  })

  it('says M17 is off on an M17 hotspot with M17 turned off, and nothing of DMR or YSF (#275)', () => {
    conn.snapshot = {
      services: {},
      modes: { DMR: { enabled: false }, YSF: { enabled: false }, M17: { enabled: false } },
      last_heard: [],
    }
    render(<Networks route={route} />)
    expect(screen.getByRole('region', { name: 'M17' })).toHaveTextContent('M17 is off on this hotspot. Turn it on in Settings → Modes.')
    expect(screen.queryByTestId('networks-row-m17')).toBeNull()
    expect(screen.queryByRole('region', { name: 'DMR' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'YSF' })).toBeNull()
  })

  it('shows the links to a viewer, without controls', async () => {
    window.history.replaceState(null, '', '/networks')
    resetAuth({ status: 'viewer' })
    conn.snapshot = {
      services: { 'ysf-gateway': '2026-12-20T20:00:00Z' },
      ysf_link: 'US-KCWide',
      ysf_gateway: { action: 'linking', reflector: 'US-KCWide', since: '2026-12-20T20:00:00Z' },
      modes: { DMR: { enabled: false }, YSF: { enabled: true } },
      last_heard: [],
    }
    const ysfProvider = { mode: 'ysf', call_mode: 'YSF', capabilities: { how: 'live', actions: ['link', 'unlink'] }, state: {} }
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ providers: [ysfProvider] }), { status: 200 }))
    render(<Networks route={route} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Networks' })).toBeInTheDocument()
    // No line under the h1 (#575); the page keeps its name.
    expect(screen.getByRole('region', { name: 'Networks' }).querySelector('h1 + *')).toHaveClass('networks-mode')
    const ysf = screen.getByRole('region', { name: 'YSF' })
    expect(within(ysf).getByTestId('networks-row-ysf')).toHaveTextContent('US-KCWide')
    expect(screen.getByRole('region', { name: 'DMR' })).toHaveTextContent('DMR is off on this hotspot. Turn it on in Settings → Modes.')
    // What's linked shows signed out too (#509); the controls are a sign-in line.
    expect(await within(ysf).findByTestId('link-now-ysf')).toHaveTextContent('Linked to US-KCWide')
    expect(within(ysf).getByTestId('link-sign-in-ysf')).toHaveTextContent('Sign in to change links.')
    // Signing in returns to this page (UI criteria E, line 16).
    expect(within(within(ysf).getByTestId('link-sign-in-ysf')).getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login?next=%2Fnetworks',
    )
    expect(within(ysf).queryByRole('searchbox')).toBeNull()
  })

  it('has the link control for someone signed in', async () => {
    resetAuth({ status: 'signed-in', user: { username: 'a', role: 'admin' }, csrf: 't' })
    conn.snapshot = undefined
    render(<Networks route={route} />)
    expect(screen.queryByText('Sign in to change links.')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'DMR' })).getByTestId('networks-row-dmr')).toBeInTheDocument()
    expect(await screen.findAllByText('Checking what this hotspot can change…')).toHaveLength(2)
  })
})
