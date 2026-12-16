import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'

function mockFetch(routes: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string) => {
      const body = routes[path]
      return Promise.resolve(
        body === undefined
          ? new Response('not found', { status: 404 })
          : new Response(JSON.stringify(body), { status: 200 }),
      )
    }),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('App', () => {
  it('shows backend health and config status', async () => {
    mockFetch({
      '/api/v1/health': { status: 'ok', version: '0.1.0' },
      '/api/v1/config/status': { present: true, valid: true },
    })
    render(<App />)
    expect(await screen.findByText('ok (v0.1.0)')).toBeInTheDocument()
    expect(await screen.findByText('Valid')).toBeInTheDocument()
  })

  it('reports an unreachable backend', async () => {
    mockFetch({})
    render(<App />)
    expect(await screen.findByText(/Unreachable: .*HTTP 404/)).toBeInTheDocument()
  })
})
