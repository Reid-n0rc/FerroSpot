// The status bar's fold by measurement (#324). jsdom has no layout: each
// item says how wide it is (`data-w`) and the bar how much room it has
// (`data-room`); the bar's scrollWidth is the sum of its shown items.
import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foldToFit, overflows, useOverflowFold } from './statusBarFold.ts'

const shownWidth = (bar: Element) =>
  [...bar.querySelectorAll('[data-w]')]
    .filter((el) => !el.hasAttribute('data-fold'))
    .reduce((sum, el) => sum + Number((el as HTMLElement).dataset.w), 0) +
  // The health pill shows while something is folded.
  (bar.hasAttribute('data-folded') ? Number((bar as HTMLElement).dataset.health ?? 0) : 0)

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset.room ? Math.max(shownWidth(this), Number(this.dataset.room)) : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return Number(this.dataset.room ?? 0)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Items 0..: the last ones fold first, as in the bar. */
function Bar({ room, items, k = 'k', extra }: { room: number; items: number[]; k?: string; extra?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const selectors = items.map((_, i) => `[data-i="${i}"]`).reverse()
  const n = useOverflowFold(ref, selectors, k)
  return (
    <div ref={ref} data-room={room} data-testid="bar" data-n={n}>
      {items.map((w, i) => (
        <span key={i} data-i={i} data-w={w} />
      ))}
      {extra && <span data-w={50} />}
    </div>
  )
}

const folded = () => Number(screen.getByTestId('bar').dataset.n)
const foldedItems = () => [...screen.getByTestId('bar').querySelectorAll('[data-fold]')].map((e) => e.getAttribute('data-i'))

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

/** A plain bar for foldToFit: `room`, items of `widths`, a health pill of `health`. */
function plainBar(room: number, widths: number[], health = 0) {
  const bar = document.createElement('div')
  bar.dataset.room = String(room)
  bar.dataset.health = String(health)
  widths.forEach((w, i) => {
    const el = document.createElement('span')
    el.dataset.w = String(w)
    el.dataset.i = String(i)
    bar.append(el)
  })
  return bar
}

describe('foldToFit', () => {
  it('folds nothing when the bar fits, and takes back an earlier fold', () => {
    const bar = plainBar(300, [100, 100, 100])
    bar.setAttribute('data-folded', '')
    bar.children[2]!.setAttribute('data-fold', '')
    expect(foldToFit(bar, ['[data-i="2"]'])).toBe(0)
    expect(bar.querySelector('[data-fold]')).toBeNull()
    expect(bar).not.toHaveAttribute('data-folded')
  })

  it('folds the listed pills in order until the bar fits, counting the health pill it shows', () => {
    // 300 in 230: one fold would do, but the health pill (40) shows with it.
    const bar = plainBar(230, [100, 100, 100], 40)
    expect(foldToFit(bar, ['[data-i="2"]', '[data-i="1"]', '[data-i="0"]'])).toBe(2)
    expect(bar).toHaveAttribute('data-folded')
    expect(overflows(bar)).toBe(false)
  })

  it('folds what it can, skipping pills that are not there', () => {
    const bar = plainBar(50, [100, 100])
    expect(foldToFit(bar, ['[data-i="9"]', '[data-i="1"]', '[data-i="0"]'])).toBe(2)
    expect(overflows(bar)).toBe(false)
  })

  it('shows no health pill when there is nothing it may fold', () => {
    const bar = plainBar(50, [100])
    expect(foldToFit(bar, ['[data-i="9"]'])).toBe(0)
    expect(bar).not.toHaveAttribute('data-folded')
  })
})

describe('useOverflowFold', () => {
  it('folds nothing when the bar fits', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    render(<Bar room={300} items={[100, 100, 100]} />)
    await frame()
    expect(folded()).toBe(0)
  })

  it('folds the last items in the next animation frame, not in React\'s commit, and counts them', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { rerender } = render(<Bar room={250} items={[100, 100, 100]} />)
    expect(foldedItems()).toEqual([])
    await frame()
    expect(foldedItems()).toEqual(['2'])
    expect(folded()).toBe(1)
    rerender(<Bar room={50} items={[100, 100, 100]} k="narrow" />)
    await frame()
    expect(folded()).toBe(3)
    // Fewer pills than were folded: never counts more than there are.
    rerender(<Bar room={50} items={[100]} k="narrow" />)
    expect(folded()).toBe(1)
  })

  it('measures again when the contents change (a new key)', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { rerender } = render(<Bar room={150} items={[100, 100, 100]} />)
    await frame()
    expect(folded()).toBe(2)
    rerender(<Bar room={150} items={[100, 50, 0]} k="shorter" />)
    await frame()
    expect(folded()).toBe(0)
    expect(foldedItems()).toEqual([])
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

  it('watches and measures nothing with nothing to fold, and takes back a fold from before', async () => {
    const { made } = fakeObserver()
    const { rerender } = render(<Bar room={150} items={[100, 100]} />)
    await frame()
    expect(folded()).toBe(1)
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    rerender(<Bar room={150} items={[]} />)
    await act(async () => {})
    expect(folded()).toBe(0)
    expect(screen.getByTestId('bar')).not.toHaveAttribute('data-folded')
    expect(made.at(-1)!.off).toBe(true)
    expect(raf).not.toHaveBeenCalled()
  })
})
