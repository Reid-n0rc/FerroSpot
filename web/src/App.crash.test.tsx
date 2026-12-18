// A page that throws while drawing leaves the shell usable (#62).
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import { navigate } from './location.ts'

vi.mock('./pages/Dashboard.tsx', () => ({
  default: () => {
    throw new Error('dashboard broke')
  },
}))

class SilentEventSource {
  readyState = 0
  addEventListener() {}
  close() {}
}

beforeEach(() => {
  vi.stubGlobal('EventSource', SilentEventSource)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a page that fails to draw', () => {
  it('shows the problem inside the page, keeps the header, and recovers on navigation', () => {
    render(<App />)
    const alert = screen.getByRole('alert')
    expect(alert).toHaveAccessibleName('This page hit a problem')
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toContainElement(alert)

    act(() => navigate('/activity'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  })
})
