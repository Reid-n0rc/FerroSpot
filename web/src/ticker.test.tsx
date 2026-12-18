import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TICK_MS, useNow } from './ticker.ts'

let renders = 0
function Clock({ id }: { id: string }) {
  renders++
  return <span data-testid={id}>{useNow()}</span>
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(10_500)
  renders = 0
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useNow', () => {
  it('starts at the current whole second and ticks once a second', () => {
    render(<Clock id="a" />)
    expect(screen.getByTestId('a')).toHaveTextContent('10000')
    act(() => vi.advanceTimersByTime(TICK_MS))
    expect(screen.getByTestId('a')).toHaveTextContent('11500')
  })

  it('runs one timer for all subscribers and stops when none are left', () => {
    const { unmount } = render(
      <>
        <Clock id="a" />
        <Clock id="b" />
      </>,
    )
    expect(vi.getTimerCount()).toBe(1)
    renders = 0
    act(() => vi.advanceTimersByTime(TICK_MS))
    expect(renders).toBe(2)
    expect(screen.getByTestId('a').textContent).toBe(screen.getByTestId('b').textContent)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is fresh again when a page mounts after a while', () => {
    const { unmount } = render(<Clock id="a" />)
    unmount()
    vi.setSystemTime(99_000)
    render(<Clock id="a" />)
    expect(screen.getByTestId('a')).toHaveTextContent('99000')
  })
})
