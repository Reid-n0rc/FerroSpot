// The dashboard's way into setup (#127): signed in, an unconfigured or
// invalid hotspot sends the tab to /setup once; a viewer gets a line.
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuth } from '../auth/session.ts'
import type { Snapshot } from '../feed.ts'
import SetupEntry from './entry.tsx'
import { REDIRECTED_KEY, resetSent, sentBefore } from './redirect.ts'

const feed = vi.hoisted(() => ({ snapshot: undefined as Partial<Snapshot> | undefined }))
vi.mock('../connection.ts', () => ({
  feedSlice: () => ({}),
  useFeedSlice: () => ({ stream: 'open', snapshot: feed.snapshot }),
}))

function configStatus(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  )
}

beforeEach(() => {
  sessionStorage.clear()
  resetSent()
  feed.snapshot = undefined
  window.history.replaceState(null, '', '/')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  resetAuth({ status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetAuth()
})

describe('signed in', () => {
  it('sends the tab to setup once when there is no config', async () => {
    configStatus({ present: false, valid: false })
    const { unmount } = render(<SetupEntry />)
    await waitFor(() => expect(window.location.pathname).toBe('/setup'))
    expect(sessionStorage.getItem(REDIRECTED_KEY)).toBe('1')
    unmount()
    // Back on the dashboard: it stays.
    window.history.replaceState(null, '', '/')
    render(<SetupEntry />)
    await new Promise((r) => setTimeout(r, 20))
    expect(window.location.pathname).toBe('/')
  })

  it('sends it for a config with mistakes, not for a valid one', async () => {
    configStatus({ present: true, valid: true })
    const { unmount } = render(<SetupEntry />)
    await new Promise((r) => setTimeout(r, 20))
    expect(window.location.pathname).toBe('/')
    unmount()
    configStatus({ present: true, valid: false })
    render(<SetupEntry />)
    await waitFor(() => expect(window.location.pathname).toBe('/setup'))
  })
})

describe('anonymous viewer', () => {
  beforeEach(() => resetAuth({ status: 'viewer' }))

  it('says setup is needed while the status has no station, never redirecting', () => {
    const { rerender } = render(<SetupEntry />)
    expect(screen.queryByTestId('setup-needed')).toBeNull()
    feed.snapshot = { connected: true }
    rerender(<SetupEntry />)
    expect(screen.getByTestId('setup-needed')).toHaveTextContent('Setup needed. This hotspot has no working station settings')
    expect(window.location.pathname).toBe('/')
    feed.snapshot = { connected: true, station: { dmr_id: 1, modem: 'null' } as Snapshot['station'] }
    rerender(<SetupEntry />)
    expect(screen.queryByTestId('setup-needed')).toBeNull()
  })

  it('shows nothing while the session is checked', () => {
    resetAuth({ status: 'checking' })
    feed.snapshot = { connected: true }
    render(<SetupEntry />)
    expect(screen.queryByTestId('setup-needed')).toBeNull()
  })
})

describe('the once-per-tab rule', () => {
  it('falls back to once per page load without storage', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {},
    }
    expect(sentBefore(broken)).toBe(false)
    expect(sentBefore(broken)).toBe(true)
    resetSent()
    expect(sentBefore(undefined)).toBe(false)
  })
})
