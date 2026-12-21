// *Browse* (#424): a sheet on a page, in place inside a sheet (one sheet at a
// time), the view loaded lazily, and a pick closing it.
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Sheet from '../Sheet.tsx'
import Browse from './Browse.tsx'
import { resetTargetPrefs } from './targetPrefs.ts'
import type { Target } from './targets.ts'

const KC: Target = { group: 'ysf', value: 'US-KCWide', id: '32453', detail: '', key: 'US-KCWIDE', region: 'US', haystack: 'us-kcwide\n32453\n' }

const props = (onPick = vi.fn()) => ({
  mode: 'ysf',
  button: 'Browse things',
  title: 'Browse the things',
  targets: [KC],
  labels: {
    search: 'Search things',
    placeholder: '',
    list: 'Things',
    count: (n: number) => `${n} things`,
    empty: 'None.',
    groups: [],
    current: 'Now',
    keys: 'Keys.',
  },
  onPick,
})

beforeEach(() => {
  localStorage.clear()
  resetTargetPrefs()
})
afterEach(() => localStorage.clear())

describe('Browse', () => {
  it('opens a full-height sheet on a page, and a pick closes it', async () => {
    const onPick = vi.fn()
    render(<Browse {...props(onPick)} />)
    const open = screen.getByRole('button', { name: 'Browse things' })
    expect(open).toHaveAttribute('aria-haspopup', 'dialog')
    expect(open).not.toHaveAttribute('aria-expanded')
    fireEvent.click(open)
    const sheet = screen.getByRole('dialog', { name: 'Browse the things' })
    expect(sheet).toHaveClass('sheet', 'browse-sheet')
    // The view's chunk loads, then the search field takes focus.
    expect(await screen.findByRole('searchbox', { name: 'Search things' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: /^US-KCWide/ }))
    expect(onPick).toHaveBeenCalledWith(KC)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens in place inside a sheet, and gives focus back to the button after a pick', async () => {
    const onPick = vi.fn()
    render(
      <Sheet title="Pill" onClose={() => {}}>
        <Browse {...props(onPick)} />
      </Sheet>,
    )
    const open = screen.getByRole('button', { name: 'Browse things' })
    expect(open).not.toHaveAttribute('aria-haspopup')
    expect(open).toHaveAttribute('aria-expanded', 'false')
    expect(open).not.toHaveAttribute('aria-controls')
    fireEvent.click(open)
    expect(open).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    const panel = document.getElementById(open.getAttribute('aria-controls')!)!
    expect(panel).toHaveClass('browse-inline')
    await screen.findByRole('grid', { name: 'Things' })
    fireEvent.click(screen.getByRole('button', { name: /^US-KCWide/ }))
    expect(onPick).toHaveBeenCalledWith(KC)
    expect(screen.queryByRole('grid')).toBeNull()
    expect(open).toHaveFocus()
    // Pressed again, it closes without a pick.
    fireEvent.click(open)
    fireEvent.click(open)
    expect(open).toHaveAttribute('aria-expanded', 'false')
  })
})
