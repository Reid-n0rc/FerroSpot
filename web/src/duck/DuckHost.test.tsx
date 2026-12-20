// The live demo bug: the duck chunk came back as HTML, its import rejected
// and the whole page turned into "This page hit a problem". Now the page
// keeps drawing and the duck simply doesn't come.
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ErrorBoundary from '../ErrorBoundary.tsx'
import DuckHost from './DuckHost.tsx'

vi.mock('./Duck.tsx', () => {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/Duck-C4Pwj3yf.js')
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete window.__ferrospotDuck
})

describe('DuckHost when the duck chunk fails', () => {
  it('renders nothing and the page still renders', async () => {
    vi.useFakeTimers()
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    window.__ferrospotDuck = { force: true }
    render(
      <ErrorBoundary>
        <main id="main">
          <h1>Dashboard</h1>
          <DuckHost />
        </main>
      </ErrorBoundary>,
    )
    act(() => void vi.advanceTimersByTime(2_000))
    vi.useRealTimers()
    await act(() => vi.dynamicImportSettled())
    await act(async () => {})
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.queryByTestId('crash')).toBeNull()
    expect(screen.queryByTestId('duck')).toBeNull()
    expect(debug).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
  })
})
