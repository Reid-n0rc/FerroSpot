// A duck that can't load or draw is left out; the page around it carries on.
import { act, render, screen } from '@testing-library/react'
import { lazy, Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DuckBoundary from './DuckBoundary.tsx'
import { resetDuckLog, safeDuck } from './safe.ts'

afterEach(() => {
  vi.restoreAllMocks()
  resetDuckLog()
})

const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/Duck-x.js'))

function Page({ duck }: { duck: React.ReactNode }) {
  return (
    <main>
      <h1>Dashboard</h1>
      <DuckBoundary>
        <Suspense fallback={null}>{duck}</Suspense>
      </DuckBoundary>
    </main>
  )
}

describe('a duck that fails', () => {
  it('renders nothing when its chunk fails to load, and the page still renders', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const Duck = lazy(safeDuck(gone))
    const { container } = render(<Page duck={<Duck />} />)
    await act(() => vi.dynamicImportSettled())
    await act(async () => {})
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(container.querySelector('main')!.children).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(debug).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
  })

  it('renders nothing when it throws while drawing, logging once however often', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    // React reports a caught render error itself; only the page matters here.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = () => {
      throw new Error('quack failed')
    }
    const Duck = lazy(safeDuck(gone))
    render(
      <>
        <Page duck={<Broken />} />
        <Page duck={<Duck />} />
      </>,
    )
    await act(async () => {})
    expect(screen.getAllByRole('heading', { name: 'Dashboard' })).toHaveLength(2)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(debug).toHaveBeenCalledTimes(1)
  })

  it('loads the real duck when the chunk is fine', async () => {
    const Fine = () => <button type="button">Quack</button>
    const Duck = lazy(safeDuck(() => Promise.resolve({ default: Fine })))
    render(<Page duck={<Duck />} />)
    expect(await screen.findByRole('button', { name: 'Quack' })).toBeInTheDocument()
  })
})
