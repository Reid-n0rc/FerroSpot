// The browse view's list (#424): a windowed grid however long the list
// (NFR-1), one Tab stop that the keys move (arrows, Home/End, Left/Right,
// type-ahead), picking and the star.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BrowseGrid, { DEFAULT_ROW_PX, DEFAULT_VIEW_PX, type BrowseGridProps } from './BrowseGrid.tsx'
import { browseRows, NO_CRITERIA, regionFromName, sortTargets, type Row, type Target } from './targets.ts'

const target = (group: string, value: string, id: string, detail = ''): Target => ({
  group,
  value,
  id,
  detail,
  key: value.toUpperCase(),
  region: regionFromName(value),
  haystack: `${value}\n${id}\n${detail}`.toLowerCase(),
})

const LIST = [
  target('ysf', 'US-KCWide', '32453', 'Kansas City'),
  target('ysf', 'DE-Germany', '27015'),
  target('ysf', 'DE-Bayern', '27016', 'Bavaria'),
  target('ysf', 'XX-World', '00010'),
  target('fcs', 'FCS00290', 'FCS002', 'Room 90'),
]

/** `n` US reflectors, US-R0000 on. */
const numbered = (n: number) =>
  Array.from({ length: n }, (_, i) => target('ysf', `US-R${String(i).padStart(4, '0')}`, String(10000 + i)))

/** The rows of `targets` by name, as TargetBrowser makes them. */
type Marks = { current?: string; favourites?: string[]; recent?: string[] }
const rowsOf = (targets: readonly Target[], marks: Marks = {}): Row[] =>
  browseRows(
    sortTargets(targets, 'name', [], 'en'),
    NO_CRITERIA,
    { current: marks.current, favourites: new Set(marks.favourites), recent: new Set(marks.recent) },
    'en',
  )

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0) as unknown as number)
  vi.stubGlobal('cancelAnimationFrame', (n: number) => clearTimeout(n))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function ui(props: Partial<BrowseGridProps> = {}) {
  const onPick = vi.fn()
  const onStar = vi.fn()
  const all: BrowseGridProps = {
    rows: rowsOf(LIST),
    label: 'Targets',
    keys: 'Arrow keys move.',
    current: 'Linked now',
    locale: 'en',
    onPick,
    onStar,
    ...props,
  }
  const r = render(<BrowseGrid {...all} />)
  const grid = () => screen.getByRole('grid', { name: 'Targets' })
  const names = () =>
    within(grid())
      .getAllByRole('row')
      .map((row) => within(row).getAllByRole('button')[0]!.querySelector('.browse-name')!.textContent)
  const rerender = (more: Partial<BrowseGridProps>) => r.rerender(<BrowseGrid {...all} {...more} />)
  return { onPick, onStar, grid, names, rerender }
}

const active = () => document.activeElement as HTMLElement

describe('BrowseGrid', () => {
  it('names each row by its visible text, with the current and recent tags', () => {
    const { grid, names } = ui({ rows: rowsOf(LIST, { current: 'XX-WORLD', recent: ['DE-GERMANY', 'XX-WORLD'] }) })
    expect(grid()).toHaveAccessibleDescription('Arrow keys move.')
    expect(grid()).toHaveAttribute('aria-rowcount', '5')
    expect(names()).toEqual(['XX-World', 'DE-Bayern', 'DE-Germany', 'FCS00290', 'US-KCWide'])
    const first = within(grid()).getAllByRole('row')[0]!
    expect(first).toHaveAttribute('data-current')
    // The current tag wins over the recent one.
    expect(within(first).getAllByRole('button')[0]).toHaveAccessibleName('XX-World Linked now 00010')
    expect(screen.getByRole('button', { name: 'DE-Germany Recent 27015 · Germany' })).toBeInTheDocument()
    // Region names come from Intl; a row without words shows its ID.
    expect(screen.getByRole('button', { name: 'US-KCWide 32453 · Kansas City · United States' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Favourite US-KCWide' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('draws no grid for no rows', () => {
    ui({ rows: [] })
    expect(screen.queryByRole('grid')).toBeNull()
    expect(screen.getByTestId('browse-scroll')).toBeEmptyDOMElement()
  })

  it('draws only a window of rows for 5,000 targets (NFR-1, the Zero 2 W profile)', () => {
    const rows = rowsOf(numbered(5000))
    const started = performance.now()
    const { grid } = ui({ rows })
    const took = performance.now() - started
    // The view's rows plus the overscan either side, never the list.
    const drawn = within(grid()).getAllByRole('row').length
    expect(drawn).toBeLessThanOrEqual(Math.ceil(DEFAULT_VIEW_PX / DEFAULT_ROW_PX) + 6)
    expect(grid()).toHaveAttribute('aria-rowcount', '5000')
    expect(grid().style.height).toBe(`${5000 * DEFAULT_ROW_PX}px`)
    // Generous for a CI runner under coverage; a full list takes seconds in jsdom.
    expect(took).toBeLessThan(1500)
  })

  it('follows the scroll box, and goes back to the top when the filters change', async () => {
    const rows = rowsOf(numbered(500))
    const { grid, rerender } = ui({ rows, resetKey: 'a' })
    const box = screen.getByTestId('browse-scroll')
    box.scrollTop = 200 * DEFAULT_ROW_PX
    await act(async () => {
      fireEvent.scroll(box)
      await new Promise((r) => setTimeout(r, 5))
    })
    const idx = within(grid()).getAllByRole('row').map((r) => Number(r.getAttribute('aria-rowindex')))
    // Row 1 stays drawn: it holds the Tab stop.
    expect(idx).toContain(1)
    expect(idx).toContain(201)
    expect(idx).not.toContain(100)
    rerender({ resetKey: 'a' })
    expect(box.scrollTop).toBe(200 * DEFAULT_ROW_PX)
    rerender({ resetKey: 'b' })
    expect(box.scrollTop).toBe(0)
  })

  it('picks a row with a click, but not while disabled', () => {
    const { onPick, rerender } = ui()
    fireEvent.click(screen.getByRole('button', { name: /^US-KCWide/ }))
    expect(onPick).toHaveBeenCalledWith(LIST[0])
    rerender({ disabled: true })
    const pick = screen.getByRole('button', { name: /^DE-Germany/ })
    expect(pick).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(pick)
    expect(onPick).toHaveBeenCalledTimes(1)
  })

  it('is one Tab stop that the arrows, Home, End, Page keys and Left/Right move', () => {
    const { grid } = ui()
    const tabbable = () => within(grid()).getAllByRole('button').filter((b) => b.tabIndex === 0)
    expect(tabbable()).toHaveLength(1)
    tabbable()[0]!.focus()
    expect(active()).toHaveAccessibleName(/^DE-Bayern/)
    fireEvent.keyDown(active(), { key: 'ArrowDown' })
    expect(active()).toHaveAccessibleName(/^DE-Germany/)
    fireEvent.keyDown(active(), { key: 'End' })
    expect(active()).toHaveAccessibleName(/^XX-World/)
    fireEvent.keyDown(active(), { key: 'PageUp' })
    expect(active()).toHaveAccessibleName(/^DE-Bayern|^DE-Germany|^FCS/)
    fireEvent.keyDown(active(), { key: 'Home' })
    expect(active()).toHaveAccessibleName(/^DE-Bayern/)
    fireEvent.keyDown(active(), { key: 'ArrowRight' })
    expect(active()).toHaveAccessibleName('Favourite DE-Bayern')
    fireEvent.keyDown(active(), { key: 'ArrowDown' })
    expect(active()).toHaveAccessibleName('Favourite DE-Germany')
    fireEvent.keyDown(active(), { key: 'ArrowLeft' })
    expect(active()).toHaveAccessibleName(/^DE-Germany/)
    expect(tabbable()).toEqual([active()])
    // Keys the grid doesn't use pass by.
    expect(fireEvent.keyDown(active(), { key: 'Tab' })).toBe(true)
    expect(fireEvent.keyDown(active(), { key: 'a', ctrlKey: true })).toBe(true)
  })

  it('keeps focus on its target as rows come and go', () => {
    const { grid, rerender } = ui()
    within(grid()).getAllByRole('button')[0]!.focus()
    fireEvent.keyDown(active(), { key: 'ArrowDown' })
    expect(active()).toHaveAccessibleName(/^DE-Germany/)
    // DE-Bayern goes: DE-Germany, now first, keeps the Tab stop.
    rerender({ rows: rowsOf(LIST.filter((x) => x.value !== 'DE-Bayern')) })
    const tabbable = within(grid()).getAllByRole('button').filter((b) => b.tabIndex === 0)
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]).toHaveAccessibleName(/^DE-Germany/)
  })

  it('jumps to a name as its first letters are typed', () => {
    const { grid } = ui()
    within(grid()).getAllByRole('button')[0]!.focus()
    let at = 1000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => at)
    const type = (key: string, gap = 50) => {
      at += gap
      return fireEvent.keyDown(active(), { key })
    }
    type('u')
    expect(active()).toHaveAccessibleName(/^US-KCWide/)
    type('x', 5000)
    expect(active()).toHaveAccessibleName(/^XX-World/)
    // A repeated letter steps through the names that start with it.
    type('d', 5000)
    expect(active()).toHaveAccessibleName(/^DE-Bayern/)
    type('d')
    expect(active()).toHaveAccessibleName(/^DE-Germany/)
    // Several letters: the first name that starts with them.
    type('f', 5000)
    type('c')
    type('s')
    expect(active()).toHaveAccessibleName(/^FCS00290/)
    // A space no name goes on with presses the button, typed name or not.
    type('d', 5000)
    expect(type(' ')).toBe(true)
    expect(type(' ', 5000)).toBe(true)
    // No match leaves focus where it was.
    type('q', 5000)
    expect(active()).toHaveAccessibleName(/^DE-Bayern/)
    clock.mockRestore()
  })

  it('types a space only where a name goes on with one; after the arrows Space presses the star', () => {
    const targets = [
      target('fcs', 'Kansas City', 'FCS001'),
      target('fcs', 'Kansas', 'FCS002'),
      target('ysf', 'US-KCWide', '32453'),
    ]
    const { grid } = ui({ rows: rowsOf(targets) })
    within(grid()).getAllByRole('button')[0]!.focus()
    let at = 1000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => at)
    const type = (key: string, gap = 50) => {
      at += gap
      return fireEvent.keyDown(active(), { key })
    }
    // From Kansas, a first letter looks from the next row on.
    for (const ch of 'kansas') type(ch)
    expect(active()).toHaveAccessibleName(/^Kansas City/)
    // "Kansas City" goes on with the space: it is typed, not pressed.
    expect(type(' ')).toBe(false)
    type('c')
    expect(active()).toHaveAccessibleName(/^Kansas City/)
    // Moving to the star ends the typed name: Space right after it toggles
    // the star (the key isn't taken), though "kansas " would still match.
    type('k', 5000)
    for (const ch of 'ansas') type(ch)
    type('ArrowRight')
    expect(active()).toHaveAccessibleName('Favourite Kansas')
    expect(type(' ')).toBe(true)
    // So do the row keys.
    type('ArrowLeft')
    type('k', 5000)
    for (const ch of 'ansas') type(ch)
    type('ArrowDown')
    type('ArrowUp')
    expect(type(' ')).toBe(true)
    clock.mockRestore()
  })

  it('stars a row in place where unstarring keeps it', () => {
    const { onStar, grid } = ui({ rows: rowsOf(LIST, { favourites: ['DE-GERMANY'] }) })
    const star = screen.getByRole('button', { name: 'Favourite DE-Germany' })
    expect(star).toHaveAttribute('aria-pressed', 'true')
    act(() => star.focus())
    fireEvent.click(star)
    expect(onStar).toHaveBeenCalledWith(expect.objectContaining({ target: LIST[1], favourite: true }))
    expect(active()).toBe(star)
    expect(within(grid()).getAllByRole('button').filter((b) => b.tabIndex === 0)).toEqual([star])
  })

  it('unstarring where the row goes moves focus to the star that takes its place', () => {
    // *Favourites*, as TargetBrowser draws it: an unstarred row leaves.
    function Favourites() {
      const [favs, setFavs] = useState(['DE-GERMANY', 'US-KCWIDE', 'XX-WORLD'])
      const rows = rowsOf(LIST, { favourites: favs }).filter((r) => r.favourite)
      const onStar = (row: Row) => setFavs((f) => f.filter((k) => k !== row.target.key))
      const none = () => {}
      return (
        <BrowseGrid
          rows={rows}
          label="Targets"
          keys=""
          current=""
          locale="en"
          onPick={none}
          onStar={onStar}
          starRemoves
        />
      )
    }
    render(<Favourites />)
    const first = screen.getByRole('button', { name: 'Favourite DE-Germany' })
    first.focus()
    fireEvent.click(first)
    expect(active()).toHaveAccessibleName('Favourite US-KCWide')
    // The last row's place is taken by the row before it.
    fireEvent.keyDown(active(), { key: 'End' })
    expect(active()).toHaveAccessibleName('Favourite XX-World')
    fireEvent.click(active())
    expect(active()).toHaveAccessibleName('Favourite US-KCWide')
  })
})
