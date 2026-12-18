import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ErrorBoundary from './ErrorBoundary.tsx'

let fail = true
function Fragile() {
  if (fail) throw new Error('boom')
  return <p>Fine</p>
}

beforeEach(() => {
  fail = true
  // React and the boundary log the caught error; keep test output clean.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ErrorBoundary', () => {
  it('shows children while nothing fails', () => {
    fail = false
    render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Fine')).toBeInTheDocument()
  })

  it('replaces a failed page with a plain message and next steps', () => {
    render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>,
    )
    const alert = screen.getByRole('alert')
    expect(alert).toHaveAccessibleName('This page hit a problem')
    expect(alert).toHaveTextContent('Your hotspot is not affected')
    expect(alert).not.toHaveTextContent('boom')
    // A next step, in words (#113's plain-language check will cover this too).
    expect(alert).toHaveTextContent('Try again, or reload the page if it keeps happening.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument()
    expect(console.error).toHaveBeenCalledWith(
      'FerroSpot: a page failed to draw',
      expect.objectContaining({ message: 'boom' }),
      expect.any(String),
    )
  })

  it('Try again draws the page again', () => {
    render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>,
    )
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Fine')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Reload page reloads', () => {
    const reload = vi.fn()
    render(
      <ErrorBoundary reload={reload}>
        <Fragile />
      </ErrorBoundary>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reload page' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('reloads the window by default', () => {
    // jsdom cannot navigate; it reports that instead of reloading.
    render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>,
    )
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Reload page' }))).not.toThrow()
  })

  it('clears itself when the reset key changes (navigation)', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="/a">
        <Fragile />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toBeInTheDocument()
    rerender(
      <ErrorBoundary resetKey="/a">
        <Fragile />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fail = false
    rerender(
      <ErrorBoundary resetKey="/b">
        <Fragile />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Fine')).toBeInTheDocument()
  })

  it('moves focus to the message when a page fails after it was shown', () => {
    fail = false
    const { rerender } = render(
      <ErrorBoundary>
        <Fragile key="1" />
      </ErrorBoundary>,
    )
    fail = true
    act(() =>
      rerender(
        <ErrorBoundary>
          <Fragile key="2" />
        </ErrorBoundary>,
      ),
    )
    expect(screen.getByRole('heading', { name: 'This page hit a problem' })).toHaveFocus()
  })
})
