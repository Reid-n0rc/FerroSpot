// What the desktop dashboard draws and stores (#426): the stored layout as
// grid items for the breakpoint the window is in, and the layout as it goes
// back into storage. Nothing stored is the station default; an older
// `{ order, hidden }` is laid out in that order (`parseGrid`'s migration).
import { type Breakpoint, COLUMNS } from './breakpoints.ts'
import { compactUp, type Item, readingOrder } from './geometry.ts'
import type { Limits } from './geometry.ts'
import { defaultGrid, type GridLayout, parseGrid, scaleTo, type Specs } from './store.ts'

/** A folded card is never under two rows: one header line with the card's
 * padding (`fitRows` gives the rows a measured header needs). */
export const FOLDED_LIMITS: Limits = { minW: 1, minH: 2 }

export interface DrawOptions {
  /** Cards whose mode is off: not drawn, their cells kept in the layout. */
  absent?: readonly string[]
  /** Folded cards, with the rows each one's header takes. */
  folded?: Readonly<Record<string, number>>
}

/** The wide (12-column) layout a stored value stands for. */
export function storedGrid(raw: string | null, specs: Specs): GridLayout {
  const fallback = defaultGrid(specs, 'desktop')
  return raw === null ? fallback : parseGrid(raw, specs, COLUMNS.desktop, fallback)
}

/** The layout the grid at `bp` draws, in that grid's own columns: the wide
 * one; on the narrow grid its own layout once it has been edited there
 * (`narrowRaw`, kept apart from the wide one), else the wide one scaled to
 * its columns (and to the rows a narrower card's content takes, `rowsIn`). */
export function layoutAt(wide: GridLayout, narrowRaw: string | null, bp: Breakpoint, specs: Specs): GridLayout {
  if (bp === 'desktop') return wide
  const scaled: GridLayout = { version: 2, items: scaleTo(wide.items, specs, bp), hidden: [...wide.hidden] }
  return narrowRaw === null ? scaled : parseGrid(narrowRaw, specs, COLUMNS[bp], scaled)
}

/** The cards to draw, in reading order: `layout` (`layoutAt`) without the
 * cards whose mode is off and with folded cards at their header's height
 * (never taller than the card). The cards under a folded one move up, in
 * their own columns; unfolding is drawing the stored layout again, so the
 * old height comes back. */
export function drawnItems(layout: GridLayout, { absent = [], folded = {} }: DrawOptions): Item[] {
  return compactUp(
    layout.items
      .filter((i) => !absent.includes(i.id))
      .map((i) => (folded[i.id] === undefined ? i : { ...i, h: Math.min(i.h, folded[i.id]!) })),
  )
}

/** The cards in `layout` whose mode is off now: their slots are kept, and
 * edit mode names them (#426). */
export const modeOff = (layout: GridLayout, absent: readonly string[]): string[] =>
  readingOrder(layout.items)
    .map((i) => i.id)
    .filter((id) => absent.includes(id))

/** The ids of the stored wide layout in reading order (top to bottom, then
 * from the inline start), and then the hidden ones: the order the pager
 * takes when its device class has none of its own (#426). */
export function readingIds(raw: string | null, specs: Specs): string[] {
  const wide = storedGrid(raw, specs)
  return [...readingOrder(wide.items).map((i) => i.id), ...wide.hidden]
}

/** The layout as stored: version 2 with every card's cell, and beside it
 * the `order` the cards read in. The hotspot's layout store keeps `order`
 * and `hidden` only (layoutSync.ts) until it stores cells too, so the cells
 * stay in this browser, and another browser of the same account lays the
 * cards out in that order. */
export function serializeStored(l: GridLayout): string {
  const items = readingOrder(l.items).map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))
  return JSON.stringify({ version: 2, items, hidden: l.hidden, order: [...items.map((i) => i.id), ...l.hidden] })
}

/** Where a card goes in the CSS grid. Columns count from the inline start,
 * so RTL needs nothing more. */
export const cellStyle = (i: Item): { gridColumn: string; gridRow: string } => ({
  gridColumn: `${i.x + 1} / span ${i.w}`,
  gridRow: `${i.y + 1} / span ${i.h}`,
})
