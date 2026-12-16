import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import { configStatus, healthStatus } from './status.ts'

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
    const health = screen.getByTestId('health')
    expect(await within(health).findByText('Online')).toBeInTheDocument()
    expect(within(health).getByText('Version 0.1.0')).toBeInTheDocument()
    const config = screen.getByTestId('config')
    expect(await within(config).findByText('Valid')).toBeInTheDocument()
    expect(config.querySelector('.badge')).toHaveAttribute('data-tone', 'ok')
  })

  it('reports an unreachable backend as an error', async () => {
    mockFetch({})
    render(<App />)
    const health = screen.getByTestId('health')
    expect(await within(health).findByText('Unreachable')).toBeInTheDocument()
    expect(within(health).getByText(/HTTP 404/)).toBeInTheDocument()
    expect(health.querySelector('.badge')).toHaveAttribute('data-tone', 'error')
  })
})

describe('status mapping', () => {
  it('maps every config state to a tone and text', () => {
    expect(configStatus({ state: 'loading' })).toEqual({ tone: 'pending', text: 'Checking' })
    expect(configStatus({ state: 'ok', data: { present: false, valid: false } })).toMatchObject({
      tone: 'warn',
      text: 'Not configured',
    })
    expect(
      configStatus({ state: 'ok', data: { present: true, valid: false, error: 'bad callsign' } }),
    ).toEqual({ tone: 'error', text: 'Invalid', detail: 'bad callsign' })
  })

  it('treats a non-ok health status as degraded', () => {
    expect(
      healthStatus({ state: 'ok', data: { status: 'starting', version: '0.1.0' } }),
    ).toMatchObject({ tone: 'warn', text: 'Degraded' })
  })
})
