import { describe, expect, it } from 'vitest'
import { type Drag, dragTo, resizeBox } from './drag.ts'
import { MAX_CARD_ROWS } from './edit.ts'
import { pitch } from './pointer.ts'
import { defaultGrid, GRID_SPECS } from './store.ts'
import { layoutAt } from './view.ts'

const wide = defaultGrid(GRID_SPECS, 'desktop')
const m = { width: 1200, cols: 12, rowHeight: 24, gap: 16 }
const p = pitch(m)
const drag = (kind: Drag['kind'], id: string): Drag => ({ kind, id, start: wide, item: wide.items.find((i) => i.id === id)! })
const at = (d: ReturnType<typeof dragTo>, id: string) => d.layout.items.find((i) => i.id === id)

describe('dragging a card on the desktop grid (#426)', () => {
  it('moves the card to the nearest cell and pushes the cards in its way down', () => {
    const d = dragTo(drag('move', 'now'), -6 * p.x + 20, 10, m, [], GRID_SPECS)
    expect(d.changed).toBe(true)
    expect(d.item).toEqual({ id: 'now', x: 0, y: 0, w: 6, h: 13 })
    expect(at(d, 'activity')).toMatchObject({ x: 0, y: 13 })
    expect(d.pushed).toBeGreaterThan(0)
  })

  it('changes nothing while the pointer is under half a cell away', () => {
    const d = dragTo(drag('move', 'now'), p.x / 2 - 1, -(p.y / 2 - 1), m, [], GRID_SPECS)
    expect(d.changed).toBe(false)
    expect(d.layout).toBe(wide)
  })

  it('starts every move from the layout the drag began on, so pushed cards come back', () => {
    const g = drag('move', 'now')
    expect(dragTo(g, -6 * p.x, 0, m, [], GRID_SPECS).changed).toBe(true)
    const back = dragTo(g, 0, 0, m, [], GRID_SPECS)
    expect(back.changed).toBe(false)
    expect(back.layout.items).toEqual(wide.items)
  })

  it('keeps a card inside the grid, never sideways past an edge', () => {
    const d = dragTo(drag('move', 'now'), 4 * p.x, 0, m, [], GRID_SPECS)
    expect(d.changed).toBe(false)
    expect(d.limit).toBe('edge')
  })

  it('resizes from the end corner to whole cells, pushing the card beside it down', () => {
    const d = dragTo(drag('resize', 'networks'), p.x * 0.6, p.y * 1.4, m, [], GRID_SPECS)
    expect(d.item).toEqual({ id: 'networks', x: 0, y: 17, w: 4, h: 9 })
    expect(at(d, 'modes')!.y).toBeGreaterThanOrEqual(26)
  })

  it('stops a resize at the smallest size, and says so', () => {
    const d = dragTo(drag('resize', 'networks'), -2 * p.x, 0, m, [], GRID_SPECS)
    expect(d.changed).toBe(false)
    expect(d.limit).toBe('min')
  })

  it('draws the resized card at the pointer, within its limits and the grid', () => {
    const g = drag('resize', 'networks')
    const from = { width: 3 * p.x - m.gap, height: 8 * p.y - m.gap }
    expect(resizeBox(g, from, 30, 50, m, GRID_SPECS)).toEqual({ width: from.width + 30, height: from.height + 50 })
    expect(resizeBox(g, from, -500, -500, m, GRID_SPECS)).toEqual({ width: 3 * p.x - m.gap, height: 4 * p.y - m.gap })
    expect(resizeBox(g, from, 5000, 1e5, m, GRID_SPECS)).toEqual({ width: m.width, height: MAX_CARD_ROWS * p.y - m.gap })
    // Its own `maxW`, and the columns left after its start.
    const capped = { ...GRID_SPECS, networks: { ...GRID_SPECS.networks!, maxW: 4 } }
    expect(resizeBox(g, from, 5000, 0, m, capped).width).toBeCloseTo(4 * p.x - m.gap)
    const late = { ...g, item: { ...g.item, x: 9 } }
    expect(resizeBox(late, from, 5000, 0, m, GRID_SPECS).width).toBeCloseTo(3 * p.x - m.gap)
  })

  it('works in the narrow grid\'s 8 columns, with the limits scaled to them', () => {
    const n = { ...m, cols: 8 }
    const q = pitch(n)
    const narrow = layoutAt(wide, null, 'desktopNarrow', GRID_SPECS)
    const item = narrow.items.find((i) => i.id === 'networks')!
    expect(item).toMatchObject({ x: 0, w: 2 })
    const g: Drag = { kind: 'resize', id: 'networks', start: narrow, item }
    // Networks is 3 wide at least on 12 columns, 2 on 8; the grid ends at 8.
    expect(resizeBox(g, { width: 200, height: 200 }, -500, 0, n, GRID_SPECS).width).toBeCloseTo(2 * q.x - n.gap)
    expect(resizeBox(g, { width: 200, height: 200 }, 5000, 0, n, GRID_SPECS).width).toBeCloseTo(n.width)
    const moved = dragTo({ ...g, kind: 'move' }, 7 * q.x, 0, n, [], GRID_SPECS)
    expect(moved.item.x + moved.item.w).toBe(8)
  })
})
