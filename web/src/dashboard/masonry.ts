// The desktop grid, packed (#260): each card goes, in order, into the column
// (or the two columns, for Activity) that is free highest up, and spans as
// many 4 px grid rows as it is tall. Cards keep their own height, so a folded
// card frees its space and the cards under it move up; no row is as tall as
// its tallest card. CSS grid places them (`.grid[data-masonry]`, index.css):
// this only measures and sets `grid-column` / `grid-row`. Without
// ResizeObserver (tests, very old browsers) the plain grid stays, top-aligned.
import { useLayoutEffect, type RefObject } from 'react'

/** Height of one packing row, px; matches `grid-auto-rows` in index.css. */
export const ROW_PX = 4

export interface PackItem {
  /** Columns it spans (clamped to the grid). */
  span: number
  /** Its height, px. */
  height: number
}

export interface Placement {
  /** First column, 0-based. */
  column: number
  span: number
  /** First packing row, 0-based. */
  row: number
  /** Packing rows it takes, the gap below it included. */
  rows: number
}

/** Where each item goes, in order: the leftmost columns that are free highest up. */
export function pack(items: readonly PackItem[], columns: number, gap: number, unit = ROW_PX): Placement[] {
  const cols = Math.max(1, Math.floor(columns))
  const tops: number[] = Array.from({ length: cols }, () => 0)
  return items.map(({ span, height }) => {
    const s = Math.min(Math.max(1, Math.floor(span)), cols)
    let column = 0
    let row = Infinity
    for (let c = 0; c + s <= cols; c++) {
      const top = Math.max(...tops.slice(c, c + s))
      if (top < row) {
        row = top
        column = c
      }
    }
    const rows = Math.max(1, Math.ceil((height + gap) / unit))
    for (let c = column; c < column + s; c++) tops[c] = row + rows
    return { column, span: s, row, rows }
  })
}

/** Lay out `grid`'s children now. Each child's `data-span` says how many
 * columns it takes; the CSS `order` (System health first while degraded)
 * comes before the DOM order. */
export function layoutGrid(grid: HTMLElement): void {
  const style = getComputedStyle(grid)
  const columns = style.gridTemplateColumns.split(' ').filter(Boolean).length
  const gap = Number.parseFloat(style.columnGap) || 0
  const slots = [...grid.children]
    .filter((el): el is HTMLElement => el instanceof HTMLElement)
    .map((el, i) => ({ el, i, order: Number(getComputedStyle(el).order) || 0 }))
    .sort((a, b) => a.order - b.order || a.i - b.i)
    .map(({ el }) => el)
  const placed = pack(
    slots.map((el) => ({ span: Number(el.dataset.span) || 1, height: el.getBoundingClientRect().height })),
    columns,
    gap,
  )
  slots.forEach((el, k) => {
    const p = placed[k] as Placement
    el.style.gridColumn = `${p.column + 1} / span ${p.span}`
    el.style.gridRow = `${p.row + 1} / span ${p.rows}`
  })
  grid.dataset.masonry = ''
}

/** Keep `ref`'s grid packed: before the first paint, then whenever a card or
 * the grid changes size (a fold, live data, a window resize) and when cards
 * are added, moved or hidden. */
export function useMasonry(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid || typeof ResizeObserver !== 'function') return
    let frame = 0
    const run = () => {
      frame = 0
      layoutGrid(grid)
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(run)
    }
    const sizes = new ResizeObserver(schedule)
    const observe = () => {
      sizes.disconnect()
      sizes.observe(grid)
      for (const el of grid.children) sizes.observe(el)
    }
    const children = new MutationObserver(() => {
      observe()
      schedule()
    })
    // System health moves first when it turns degraded (its CSS `order`),
    // which needn't change any size.
    const degraded = new MutationObserver(schedule)
    observe()
    children.observe(grid, { childList: true })
    degraded.observe(grid, { subtree: true, attributeFilter: ['data-degraded'] })
    run()
    return () => {
      sizes.disconnect()
      children.disconnect()
      degraded.disconnect()
      if (frame !== 0) cancelAnimationFrame(frame)
      delete grid.dataset.masonry
      for (const el of grid.children) {
        if (el instanceof HTMLElement) {
          el.style.gridColumn = ''
          el.style.gridRow = ''
        }
      }
    }
  }, [ref])
}
