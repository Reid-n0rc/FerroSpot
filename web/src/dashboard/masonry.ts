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

interface Hole {
  column: number
  start: number
  end: number
}

/** Where each item goes, in order: the leftmost columns that are free
 * highest up (for a wide item, the place that leaves the least space
 * unused above it). Space a wide item leaves above it in a shorter column
 * is filled by a later one-column item that fits there, so System health
 * moved first, or a short Now card, leaves no hole beside Activity. */
export function pack(items: readonly PackItem[], columns: number, gap: number, unit = ROW_PX): Placement[] {
  const cols = Math.max(1, Math.floor(columns))
  const tops: number[] = Array.from({ length: cols }, () => 0)
  const holes: Hole[] = []
  return items.map(({ span, height }) => {
    const s = Math.min(Math.max(1, Math.floor(span)), cols)
    const rows = Math.max(1, Math.ceil((height + gap) / unit))
    if (s === 1) {
      const fits = holes.filter((h) => h.end - h.start >= rows).sort((a, b) => a.start - b.start || a.column - b.column)
      const hole = fits[0]
      if (hole) {
        const placed = { column: hole.column, span: 1, row: hole.start, rows }
        hole.start += rows
        return placed
      }
    }
    let column = 0
    let row = Infinity
    let waste = Infinity
    for (let c = 0; c + s <= cols; c++) {
      const under = tops.slice(c, c + s)
      const top = Math.max(...under)
      const unused = under.reduce((n, t) => n + top - t, 0)
      if (top < row || (top === row && unused < waste)) {
        row = top
        column = c
        waste = unused
      }
    }
    for (let c = column; c < column + s; c++) {
      if ((tops[c] as number) < row) holes.push({ column: c, start: tops[c] as number, end: row })
      tops[c] = row + rows
    }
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

/** Keep `ref`'s grid packed: before the first paint, then whenever a card
 * changes size (a fold, live data, a wider or narrower grid, which resizes
 * every card) and when cards are added, moved or hidden. It lays out in the
 * ResizeObserver callback itself, before the frame is painted, so a frame
 * never shows new heights at old places. Only the cards are observed: they
 * keep their size when placed (`align-self: start`), so placing them doesn't
 * report again, while the grid's own height does change.
 *
 * The first pack, too, waits for the observer's first report, which comes
 * in the first frame after the browser has laid the cards out, still before
 * it paints. Packing in the layout effect instead forced a second, synchronous
 * layout of the whole page inside React's first render: the longest task of
 * the dashboard's first load on a slow phone (#267). */
export function useMasonry(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid || typeof ResizeObserver !== 'function') return
    const run = () => layoutGrid(grid)
    const sizes = new ResizeObserver(run)
    const observe = () => {
      sizes.disconnect()
      for (const el of grid.children) sizes.observe(el)
    }
    const children = new MutationObserver(() => {
      observe()
      run()
    })
    // System health moves first when it turns degraded (its CSS `order`),
    // which needn't change any size.
    const degraded = new MutationObserver(run)
    observe()
    children.observe(grid, { childList: true })
    degraded.observe(grid, { subtree: true, attributeFilter: ['data-degraded'] })
    return () => {
      sizes.disconnect()
      children.disconnect()
      degraded.disconnect()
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
