import { act, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { layoutGrid, pack, useMasonry } from './masonry.ts'

describe('pack (#260)', () => {
  it('puts each card in the column that is free highest up, leftmost first', () => {
    // Three columns, 16 px gap, 4 px rows: Activity is two columns wide.
    const placed = pack(
      [
        { span: 1, height: 200 }, // Now
        { span: 2, height: 400 }, // Activity
        { span: 1, height: 44 }, // a folded card
        { span: 1, height: 100 },
      ],
      3,
      16,
    )
    expect(placed).toEqual([
      { column: 0, span: 1, row: 0, rows: 54 },
      { column: 1, span: 2, row: 0, rows: 104 },
      // Under Now, not under Activity: no gap left by a tall row.
      { column: 0, span: 1, row: 54, rows: 15 },
      { column: 0, span: 1, row: 69, rows: 29 },
    ])
  })

  it('fills the space a wide card leaves above it in a shorter column', () => {
    // System health first (degraded), then Now, then Activity: Activity goes
    // where it leaves the least unused space, and Radio fills what is left.
    const placed = pack(
      [
        { span: 1, height: 84 }, // System health
        { span: 1, height: 300 }, // Now
        { span: 2, height: 400 }, // Activity
        { span: 1, height: 100 }, // Radio: fits under System health
        { span: 1, height: 500 }, // Modes: too tall for what is left
      ],
      3,
      16,
    )
    expect(placed).toEqual([
      { column: 0, span: 1, row: 0, rows: 25 },
      { column: 1, span: 1, row: 0, rows: 79 },
      // Columns 1-2 and 0-1 both start at row 79; 0-1 leaves 54 rows unused, 1-2 leaves 79.
      { column: 0, span: 2, row: 79, rows: 104 },
      { column: 0, span: 1, row: 25, rows: 29 },
      { column: 2, span: 1, row: 0, rows: 129 },
    ])
  })

  it('clamps a span to the grid and keeps one column without a layout', () => {
    expect(pack([{ span: 2, height: 10 }], 1, 0)).toEqual([{ column: 0, span: 1, row: 0, rows: 3 }])
    expect(pack([{ span: 0, height: 0 }], 0, 0)).toEqual([{ column: 0, span: 1, row: 0, rows: 1 }])
  })
})

/** A grid whose children report `heights`, in a two-column layout. */
function grid(heights: number[], spans: (number | undefined)[] = []) {
  const el = document.createElement('div')
  el.style.gridTemplateColumns = '300px 300px'
  el.style.columnGap = '16px'
  heights.forEach((h, i) => {
    const child = document.createElement('div')
    if (spans[i]) child.dataset.span = String(spans[i])
    child.getBoundingClientRect = () => ({ height: h }) as DOMRect
    el.append(child)
  })
  document.body.append(el)
  return el
}

describe('layoutGrid', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('places the children and marks the grid packed', () => {
    const el = grid([100, 40, 60], [undefined, undefined, 2])
    layoutGrid(el)
    const [a, b, c] = [...el.children] as HTMLElement[]
    expect(el.dataset.masonry).toBe('')
    expect(a?.style.gridColumn).toBe('1 / span 1')
    expect(a?.style.gridRow).toBe('1 / span 29')
    expect(b?.style.gridColumn).toBe('2 / span 1')
    expect(c?.style.gridColumn).toBe('1 / span 2')
    expect(c?.style.gridRow).toBe('30 / span 19')
  })

  it('takes the CSS order first (System health while degraded)', () => {
    const el = grid([100, 40])
    ;(el.children[1] as HTMLElement).style.order = '-1'
    layoutGrid(el)
    expect((el.children[1] as HTMLElement).style.gridRow).toBe('1 / span 14')
    expect((el.children[0] as HTMLElement).style.gridColumn).toBe('2 / span 1')
  })
})

function Grid({ n }: { n: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useMasonry(ref)
  return (
    <div ref={ref} style={{ gridTemplateColumns: '300px 300px' }} data-testid="grid">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} />
      ))}
    </div>
  )
}

describe('useMasonry', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('leaves the plain grid without ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { getByTestId } = render(<Grid n={2} />)
    expect(getByTestId('grid')).not.toHaveAttribute('data-masonry')
  })

  it('packs on the first resize report (before the first paint), again when a card resizes or is added, and undoes it on unmount', async () => {
    const observers: { fn: () => void; observed: Element[] }[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observed: Element[] = []
        fn: () => void
        constructor(fn: () => void) {
          this.fn = fn
          observers.push(this)
        }
        observe(el: Element) {
          this.observed.push(el)
        }
        disconnect() {
          this.observed = []
        }
      },
    )
    const { getByTestId, rerender, unmount } = render(<Grid n={2} />)
    const el = getByTestId('grid')
    const ro = observers[0]!
    // The cards, not the grid.
    expect(ro.observed).toEqual([...el.children])
    // No forced layout in the render (#267): the observer's first report,
    // in the first frame before it is painted, packs the grid.
    expect(el).not.toHaveAttribute('data-masonry')
    act(() => ro.fn())
    expect(el).toHaveAttribute('data-masonry')
    const second = el.children[1] as HTMLElement
    expect(second.style.gridColumn).toBe('2 / span 1')

    // A card grows: laid out again at once.
    second.style.gridColumn = ''
    act(() => ro.fn())
    expect(second.style.gridColumn).toBe('2 / span 1')

    // A new card is observed and placed.
    rerender(<Grid n={3} />)
    await act(async () => {})
    expect(ro.observed).toHaveLength(3)
    expect((el.children[2] as HTMLElement).style.gridColumn).toBe('1 / span 1')

    // A degraded card moves first without changing size.
    ;(el.children[2] as HTMLElement).style.gridColumn = ''
    el.children[2]!.setAttribute('data-degraded', 'true')
    await act(async () => {})
    expect((el.children[2] as HTMLElement).style.gridColumn).toBe('1 / span 1')

    unmount()
    expect(el).not.toHaveAttribute('data-masonry')
    expect((el.children[0] as HTMLElement).style.gridColumn).toBe('')
  })
})
