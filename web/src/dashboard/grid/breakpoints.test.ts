import { describe, expect, it } from 'vitest'
import { COLUMNS, gridBreakpoint, rowsIn, scaleLayout, specIn } from './breakpoints.ts'
import type { Item } from './geometry.ts'

const card = (id: string, x: number, y: number, w: number, h: number): Item => ({ id, x, y, w, h })

describe('grid breakpoints (#426)', () => {
  it('uses 12 columns wide and 8 below 1200 px', () => {
    expect(COLUMNS).toEqual({ desktop: 12, desktopNarrow: 8 })
    expect(gridBreakpoint(1199)).toBe('desktopNarrow')
    expect(gridBreakpoint(900)).toBe('desktopNarrow')
    expect(gridBreakpoint(1200)).toBe('desktop')
    expect(gridBreakpoint(1830)).toBe('desktop')
  })

  it('scales a spec to another column count, never below its minimum', () => {
    expect(specIn({ w: 3, h: 8, minW: 3, minH: 4 }, 8)).toEqual({ w: 2, h: 8, minW: 2, minH: 4 })
    expect(specIn({ w: 6, h: 8, minW: 4, minH: 4, maxW: 9 }, 8)).toEqual({ w: 4, h: 8, minW: 3, minH: 4, maxW: 6 })
    expect(specIn({ w: 1, h: 1, minW: 2, minH: 1, maxW: 2 }, 6)).toEqual({ w: 1, h: 1, minW: 1, minH: 1, maxW: 1 })
    expect(specIn({ w: 12, h: 1, minW: 12, minH: 1 }, 8).minW).toBe(8)
  })

  it('scales a layout by its edges, so cards that shared an edge still do', () => {
    const wide = [card('a', 0, 0, 6, 4), card('b', 0, 4, 3, 2), card('c', 3, 4, 3, 2), card('d', 6, 0, 6, 6)]
    expect(scaleLayout(wide, 12, 8, () => ({ minW: 1, minH: 1 }))).toEqual([
      card('a', 0, 0, 4, 4),
      card('d', 4, 0, 4, 6),
      card('b', 0, 4, 2, 2),
      card('c', 2, 4, 2, 2),
    ])
  })

  it('gives a card the rows its content takes on the narrow grid, and pushes the cards under it down', () => {
    const spec = { w: 3, h: 7, hNarrow: 9, minW: 3, minH: 4 }
    expect(rowsIn(spec, 7, 8)).toBe(9)
    // A card the user made taller or shorter grows by the same share, rounded up.
    expect(rowsIn(spec, 14, 8)).toBe(18)
    expect(rowsIn(spec, 4, 8)).toBe(6)
    // The wide grid, and a card that doesn't wrap, keep their rows.
    expect(rowsIn(spec, 7, 12)).toBe(7)
    expect(rowsIn({ w: 6, h: 13, minW: 3, minH: 4 }, 13, 8)).toBe(13)
    expect(rowsIn({ ...spec, hNarrow: 5 }, 7, 8)).toBe(7)
    const wide = [card('a', 0, 0, 6, 4), card('b', 0, 4, 6, 2), card('d', 6, 0, 6, 6)]
    const rows = (i: Item) => (i.id === 'a' ? 6 : i.h)
    expect(scaleLayout(wide, 12, 8, () => ({ minW: 1, minH: 1 }), rows)).toEqual([
      card('a', 0, 0, 4, 6),
      card('d', 4, 0, 4, 6),
      card('b', 0, 6, 4, 2),
    ])
  })

  it('widens a card to its minimum and pushes what it then covers down', () => {
    const wide = [card('a', 0, 0, 3, 4), card('b', 3, 0, 9, 4)]
    const out = scaleLayout(wide, 12, 4, (id) => ({ minW: id === 'a' ? 2 : 1, minH: 1 }))
    expect(out).toEqual([card('a', 0, 0, 2, 4), card('b', 1, 4, 3, 4)])
    // A card wider than the grid is cut to it.
    expect(scaleLayout([card('a', 6, 0, 6, 2)], 12, 4, () => ({ minW: 9, minH: 1 }))).toEqual([card('a', 0, 0, 4, 2)])
  })
})
