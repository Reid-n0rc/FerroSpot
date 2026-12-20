// The status bar's fold by measurement (#324). jsdom has no layout: each
// item says how wide it is (`data-w`) and the bar how much room it has
// (`data-room`); the bar's scrollWidth is the sum of its shown items.
import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { overflows, useOverflowFold } from './statusBarFold.ts'

const widths = (bar: Element) =>
  [...bar.children].reduce((sum, el) => sum + Number((el as HTMLElement).dataset.w ?? 0), 0)

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset.room ? Math.max(widths(this), Number(this.dataset.room)) : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return Number(this.dataset.room ?? 0)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Items `a`..: the last ones fold first, as in the bar. */
function Bar({ room, items, k = 'k', extra }: { room: number; items: number[]; k?: string; extra?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const n = useOverflowFold(ref, items.length, k)
  return (
    <div ref={ref} data-room={room} data-testid="bar" data-n={n}>
      {items.map((w, i) => (
        <span key={i} data-w={i >= items.length - n ? 0 : w} />
      ))}
      {extra && <span data-w={50} />}
    </div>
  )
}

const folded = () => Number(screen.getByTestId('bar').dataset.n)

/** Let the measuring animation frame run. */
const frame = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())))

/** A ResizeObserver whose reports the test sends. */
function fakeObserver() {
  const made: { fn: ResizeObserverCallback; observed: Set<Element>; off: boolean }[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      me: (typeof made)[number]
      constructor(fn: ResizeObserverCallback) {
        this.me = { fn, observed: new Set(), off: false }
        made.push(this.me)
      }
      observe(el: Element) {
        this.me.observed.add(el)
      }
      disconnect() {
        this.me.off = true
        this.me.observed.clear()
      }
    },
  )
  const report = (sizes: [Element, number][]) =>
    act(() =>
      made.at(-1)!.fn(
        sizes.map(([target, width]) => ({ target, contentRect: { width } }) as unknown as ResizeObserverEntry),
        {} as ResizeObserver,
      ),
    )
  return { made, report }
}

describe('useOverflowFold', () => {
  it('folds nothing when the bar fits', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    render(<Bar room={300} items={[100, 100, 100]} />)
    await frame()
    expect(folded()).toBe(0)
    expect(overflows(screen.getByTestId('bar'))).toBe(false)
  })

  it('folds the last items one at a time until the bar fits, in a frame, and all of them at most', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { rerender } = render(<Bar room={250} items={[100, 100, 100]} />)
    // Not in React's commit: in the next animation frame.
    expect(folded()).toBe(0)
    await frame()
    expect(folded()).toBe(1)
    rerender(<Bar room={50} items={[100, 100, 100]} k="narrow" />)
    await frame()
    expect(folded()).toBe(3)
    expect(overflows(screen.getByTestId('bar'))).toBe(false)
    // Fewer items than were folded: never more than there are.
    rerender(<Bar room={50} items={[100]} k="narrow" />)
    expect(folded()).toBe(1)
  })

  it('starts over when the contents change (a new key)', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { rerender } = render(<Bar room={150} items={[100, 100, 100]} />)
    await frame()
    expect(folded()).toBe(2)
    rerender(<Bar room={150} items={[100, 50, 0]} k="shorter" />)
    await frame()
    expect(folded()).toBe(0)
  })

  it('measures again when a size changes, not when sizes stay the same', async () => {
    const { made, report } = fakeObserver()
    const { unmount } = render(<Bar room={150} items={[100, 100, 100]} />)
    await frame()
    const bar = screen.getByTestId('bar')
    expect(folded()).toBe(2)
    expect(made).toHaveLength(1)
    expect(made[0]!.observed.has(bar)).toBe(true)
    expect(made[0]!.observed.size).toBe(4)
    // The first report only notes the sizes.
    bar.dataset.room = '400'
    report([[bar, 150]])
    await frame()
    expect(folded()).toBe(2)
    // The window got wider: everything fits again.
    report([[bar, 400]])
    await frame()
    expect(folded()).toBe(0)
    // The same size again (a fold that ended where it was) changes nothing.
    bar.dataset.room = '150'
    report([[bar, 400]])
    await frame()
    expect(folded()).toBe(0)
    report([[bar, 150]])
    await frame()
    expect(folded()).toBe(2)
    unmount()
    expect(made[0]!.off).toBe(true)
  })

  it('measures again when something is added to the bar (Sign in showing up)', async () => {
    const { made } = fakeObserver()
    const { rerender } = render(<Bar room={300} items={[100, 100, 100]} />)
    await frame()
    expect(folded()).toBe(0)
    rerender(<Bar room={300} items={[100, 100, 100]} extra />)
    // The mutation observer reports after the render; the frame after that.
    await act(async () => {})
    await frame()
    expect(folded()).toBe(1)
    expect(made[0]!.observed.size).toBe(5)
  })

  it('drops a measurement still waiting for its frame when the bar goes', () => {
    fakeObserver()
    const cancel = vi.spyOn(window, 'cancelAnimationFrame')
    const { unmount } = render(<Bar room={10} items={[100]} />)
    unmount()
    expect(cancel).toHaveBeenCalled()
  })

  it('watches and measures nothing with nothing to fold', async () => {
    const { made } = fakeObserver()
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    render(<Bar room={10} items={[]} />)
    await act(async () => {})
    expect(folded()).toBe(0)
    expect(made).toHaveLength(0)
    expect(raf).not.toHaveBeenCalled()
  })
})
