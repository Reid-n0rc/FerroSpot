// Dragging a card's handle on the desktop grid (#426): the pointer's travel
// since the drag began, snapped to cells, applied to the layout as it was
// when the drag began. Every pointer move starts again from that layout, so
// cards pushed out of the way come back when the card moves on, and Escape
// only has to drop the result. Pure; the caller measures.
import { COLUMNS } from './breakpoints.ts'
import { type Edit, editCard, MAX_CARD_ROWS } from './edit.ts'
import type { Item } from './geometry.ts'
import { type Metrics, pitch, snapCell, snapSize } from './pointer.ts'
import type { GridLayout, Specs } from './store.ts'

export interface Drag {
  kind: 'move' | 'resize'
  id: string
  /** The layout when the drag began. */
  start: GridLayout
  /** The card's stored cell then, among the cards that are drawn. */
  item: Item
}

/** Where a drag of `dx` px (towards the inline end) and `dy` px (down) puts
 * the card: the move handle moves its start corner, the resize handle its
 * end corner, each to the nearest cell. */
export function dragTo(drag: Drag, dx: number, dy: number, m: Metrics, absent: readonly string[], specs: Specs): Edit {
  const p = pitch(m)
  const { item } = drag
  const op =
    drag.kind === 'move'
      ? snapCell(item.x * p.x + dx, item.y * p.y + dy, m)
      : snapSize(item.w * p.x - m.gap + dx, item.h * p.y - m.gap + dy, m)
  return editCard(drag.start, drag.id, op, absent, specs)
}

/** The size in px a card is drawn at while its resize handle is dragged:
 * it follows the pointer, but stops at the card's limits and the grid's
 * edge rather than shrinking past them and springing back. `from` is the
 * card's size in px when the drag began. */
export function resizeBox(
  drag: Drag,
  from: { width: number; height: number },
  dx: number,
  dy: number,
  m: Metrics,
  specs: Specs,
): { width: number; height: number } {
  const p = pitch(m)
  const spec = specs[drag.id]!
  const px = (cells: number, step: number) => cells * step - m.gap
  const maxW = Math.min(spec.maxW ?? COLUMNS.desktop, COLUMNS.desktop - drag.item.x)
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi))
  return {
    width: clamp(from.width + dx, px(spec.minW, p.x), px(maxW, p.x)),
    height: clamp(from.height + dy, px(spec.minH, p.y), px(spec.maxH ?? MAX_CARD_ROWS, p.y)),
  }
}
