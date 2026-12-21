// Networks page (#241): each mode's links, and the link control when signed in.
import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuth } from '../auth/session.ts'
import type { Snapshot } from '../feed.ts'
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
  vi.unstubAllGlobals()
  resetAuth()
})

describe('Networks page', () => {
  it('shows the links to a viewer, without controls', () => {
    resetAuth({ status: 'viewer' })
    conn.snapshot = {
      services: { 'ysf-gateway': '2026-12-20T20:00:00Z' },
      ysf_link: 'US-KCWide',
      ysf_gateway: { action: 'linking', reflector: 'US-KCWide', since: '2026-12-20T20:00:00Z' },
      modes: { DMR: { enabled: false }, YSF: { enabled: true } },
      last_heard: [],
    }
    render(<Networks route={route} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Networks' })).toBeInTheDocument()
    expect(screen.getByText('Sign in to link, unlink or switch talkgroups.')).toBeInTheDocument()
    const ysf = screen.getByRole('region', { name: 'YSF' })
    expect(within(ysf).getByTestId('networks-row-ysf')).toHaveTextContent('US-KCWide')
    expect(screen.getByRole('region', { name: 'DMR' })).toHaveTextContent('DMR is off on this hotspot. Turn it on in Settings → Modes.')
    expect(screen.queryByTestId('link-control-ysf')).toBeNull()
  })

  it('has the link control for someone signed in', async () => {
    resetAuth({ status: 'signed-in', user: { username: 'a', role: 'admin' }, csrf: 't' })
    conn.snapshot = undefined
    render(<Networks route={route} />)
    expect(screen.queryByText('Sign in to link, unlink or switch talkgroups.')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'DMR' })).getByTestId('networks-row-dmr')).toBeInTheDocument()
    expect(await screen.findAllByText('Checking what this hotspot can change…')).toHaveLength(2)
  })
})
