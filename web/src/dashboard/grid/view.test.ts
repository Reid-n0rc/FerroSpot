import { describe, expect, it } from 'vitest'
import { COLUMNS } from './breakpoints.ts'
import { compactUp, type Item, readingOrder, widthRuleViolations } from './geometry.ts'
import { DEFAULT_ITEMS, defaultGrid, GRID_SPECS, hideCard, parseGrid, serializeGrid } from './store.ts'
import { editCard } from './edit.ts'
import { cellStyle, drawnItems, FOLDED_LIMITS, layoutAt, modeOff, readingIds, serializeStored, storedGrid } from './view.ts'

const at = (items: readonly Item[], id: string) => items.find((i) => i.id === id)
const ids = (items: readonly Item[]) => items.map((i) => i.id)
const wide = defaultGrid(GRID_SPECS, 'desktop')
const narrowWide = layoutAt(wide, null, 'desktopNarrow', GRID_SPECS)

describe('what the desktop grid draws (#426)', () => {
  it('draws the station default when nothing is stored, or what is stored cannot be read', () => {
    expect(storedGrid(null, GRID_SPECS).items).toEqual(compactUp(DEFAULT_ITEMS))
    expect(storedGrid('not json', GRID_SPECS)).toEqual(wide)
    expect(storedGrid('{"version":3}', GRID_SPECS)).toEqual(wide)
  })

  it('lays an older { order, hidden } out in that order, without a step (NFR-12)', () => {
    const old = storedGrid(JSON.stringify({ order: ['health', 'now'], hidden: ['services'] }), GRID_SPECS)
    expect(old.hidden).toEqual(['services'])
    expect(ids(old.items).slice(0, 4)).toEqual(['health', 'now', 'activity', 'radio'])
    expect(at(old.items, 'health')).toEqual({ id: 'health', x: 0, y: 0, w: 6, h: 9 })
  })

  it('stores every cell, with the reading order the hotspot keeps beside it', () => {
    const moved = editCard(wide, 'radio', { dy: -1 }, [], GRID_SPECS).layout
    const stored = JSON.parse(serializeStored(hideCard(moved, 'modes')))
    expect(stored.version).toBe(2)
    expect(stored.hidden).toEqual(['modes'])
    expect(stored.items[1]).toEqual({ id: 'radio', x: 6, y: 0, w: 6, h: 18 })
    expect(stored.order.slice(0, 2)).toEqual(['activity', 'radio'])
    expect(stored.order.at(-1)).toBe('modes')
    // Read back as the same layout, cells and all.
    const back = storedGrid(serializeStored(moved), GRID_SPECS)
    expect(back).toEqual(parseGrid(serializeStored(moved), GRID_SPECS, COLUMNS.desktop, wide))
    expect(back.items).toEqual(moved.items)
  })

  it('draws the wide layout as it is, and the narrow one scaled to 8 columns', () => {
    expect(drawnItems(wide, {})).toEqual(wide.items)
    const narrow = drawnItems(narrowWide, {})
    expect(at(narrow, 'activity')).toEqual({ id: 'activity', x: 0, y: 0, w: 4, h: 19 })
    expect(at(narrow, 'modes')).toEqual({ id: 'modes', x: 2, y: 19, w: 2, h: 9 })
    // A folded card is its header there too.
    const folded = drawnItems(narrowWide, { folded: { activity: 2 } })
    expect(at(folded, 'activity')!.h).toBe(2)
    expect(at(folded, 'networks')).toEqual({ id: 'networks', x: 0, y: 2, w: 2, h: 9 })
    expect(widthRuleViolations(narrow)).toEqual([])
    expect(Math.max(...narrow.map((i) => i.x + i.w))).toBe(COLUMNS.desktopNarrow)
  })

  it('leaves out a card whose mode is off and folds a card to its header, in its own columns', () => {
    const drawn = drawnItems(wide, {
      absent: ['satellites'],
      folded: { activity: FOLDED_LIMITS.minH, networks: 3 },
    })
    expect(at(drawn, 'satellites')).toBeUndefined()
    expect(at(drawn, 'activity')?.h).toBe(2)
    // A header that wraps takes the rows it needs; the pair's other card stays.
    expect(at(drawn, 'networks')).toEqual({ id: 'networks', x: 0, y: 2, w: 3, h: 3 })
    expect(at(drawn, 'modes')).toEqual({ id: 'modes', x: 3, y: 2, w: 3, h: 8 })
    expect(at(drawn, 'services')?.y).toBe(10)
    expect(at(drawn, 'radio')?.y).toBe(13)
    // A header taller than the card never makes a folded card grow.
    expect(at(drawnItems(wide, { folded: { modes: 20 } }), 'modes')?.h).toBe(8)
  })

  it('keeps the narrow grid\'s own layout apart from the wide one once it is edited there', () => {
    // Edited on the narrow grid: stored in its 8 columns, the wide one untouched.
    const edited = editCard(narrowWide, 'modes', { w: 4, h: 9 }, [], GRID_SPECS, COLUMNS.desktopNarrow).layout
    const own = layoutAt(wide, serializeGrid(edited), 'desktopNarrow', GRID_SPECS)
    expect(at(own.items, 'modes')).toMatchObject({ w: 4 })
    expect(own).toEqual(parseGrid(serializeGrid(edited), GRID_SPECS, COLUMNS.desktopNarrow, narrowWide))
    // An edit of the wide layout doesn't reach it.
    const wider = editCard(wide, 'radio', { dy: -1 }, [], GRID_SPECS).layout
    expect(layoutAt(wider, serializeGrid(edited), 'desktopNarrow', GRID_SPECS)).toEqual(own)
    expect(layoutAt(wider, null, 'desktopNarrow', GRID_SPECS)).not.toEqual(narrowWide)
    // The wide grid is always the wide layout; the scaled one hides what it hides.
    expect(layoutAt(wide, serializeGrid(edited), 'desktop', GRID_SPECS)).toBe(wide)
    expect(layoutAt(hideCard(wide, 'radio'), null, 'desktopNarrow', GRID_SPECS).hidden).toEqual(['radio'])
    // Unreadable: the scaled one.
    expect(layoutAt(wide, 'not json', 'desktopNarrow', GRID_SPECS)).toEqual(narrowWide)
  })

  it('names the cards that keep a slot while their mode is off, in reading order', () => {
    expect(modeOff(wide, ['satellites', 'now'])).toEqual(['now', 'satellites'])
    expect(modeOff(hideCard(wide, 'satellites'), ['satellites'])).toEqual([])
  })

  it('gives the pager the desktop grid\'s reading order, the hidden cards last', () => {
    expect(readingIds(null, GRID_SPECS)).toEqual(['activity', 'now', 'radio', 'networks', 'modes', 'services', 'health', 'satellites'])
    const moved = editCard(wide, 'now', { x: 0, y: 0 }, [], GRID_SPECS).layout
    const order = readingIds(serializeStored(hideCard(moved, 'radio')), GRID_SPECS)
    expect(order).toEqual([...readingOrder(hideCard(moved, 'radio').items).map((i) => i.id), 'radio'])
    expect(order[0]).toBe('now')
  })

  it('places a card by its cell, columns and rows from 1', () => {
    expect(cellStyle({ id: 'radio', x: 6, y: 12, w: 6, h: 18 })).toEqual({ gridColumn: '7 / span 6', gridRow: '13 / span 18' })
  })
})
