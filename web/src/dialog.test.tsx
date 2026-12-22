// The focus trap of sheets and the palette (#478, docs/ux.md "Sheets"): what
// Tab stops at, the order it wraps in, and where focus goes back on close.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { focusables, isRendered, nextFocus, returnTarget, useModal } from './dialog.ts'

/** `html` in a fresh box on the page. */
function box(html: string): HTMLElement {
  const el = document.createElement('div')
  el.innerHTML = html
  document.body.append(el)
  return el
}

const ids = (els: HTMLElement[]) => els.map((el) => el.id)

describe('isRendered', () => {
  it('asks checkVisibility, counting visibility: hidden too', () => {
    const el = document.createElement('button')
    const check = vi.fn(() => false)
    el.checkVisibility = check
    expect(isRendered(el)).toBe(false)
    expect(check).toHaveBeenCalledWith({ visibilityProperty: true })
  })

  it('falls back to the layout boxes where checkVisibility is missing', () => {
    const el = document.createElement('button')
    Object.defineProperty(el, 'checkVisibility', { value: undefined })
    const rects = vi.spyOn(el, 'getClientRects')
    rects.mockReturnValue([] as unknown as DOMRectList)
    expect(isRendered(el), 'display: none draws no box').toBe(false)
    rects.mockReturnValue([new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList)
    expect(isRendered(el)).toBe(true)
  })
})

describe('focusables', () => {
  it('skips what Tab skips: tabindex="-1", disabled, [hidden], inert and not drawn', () => {
    const b = box(`
      <button id="a">a</button>
      <button id="roving" tabindex="-1">row</button>
      <button id="off" disabled>off</button>
      <div hidden><button id="in-hidden">h</button></div>
      <button id="hidden" hidden>h</button>
      <div inert><a id="in-inert" href="#">i</a></div>
      <button id="phone-only" style="display: none">Filters</button>
      <div style="display: none"><select id="folded"></select></div>
      <div tabindex="0" id="cell">cell</div>
      <span tabindex="-1" id="heading">h</span>
      <a id="anchor">no href</a>
      <details><summary id="sum">How this works</summary><a id="in-closed" href="#">x</a></details>
      <textarea id="last"></textarea>`)
    expect(ids(focusables(b))).toEqual(['a', 'cell', 'sum', 'last'])
  })

  it('skips a disabled control even with a tabindex, and inputs in a disabled fieldset', () => {
    const b = box(`
      <button id="a">a</button>
      <button id="off" tabindex="0" disabled>off</button>
      <fieldset disabled><input id="in-off"><legend><input id="in-legend"></legend></fieldset>
      <input id="last">`)
    // An input in the first legend of a disabled fieldset stays usable.
    expect(ids(focusables(b))).toEqual(['a', 'in-legend', 'last'])
  })

  it('drops what the rendered check says isn’t drawn', () => {
    const b = box('<button id="a">a</button><button id="b">b</button>')
    expect(ids(focusables(b, (el) => el.id !== 'a'))).toEqual(['b'])
  })

  it('keeps one radio per group: the checked one, else the first', () => {
    const b = box(`
      <input type="radio" name="theme" id="t1"><input type="radio" name="theme" id="t2" checked>
      <input type="radio" name="theme" id="t3">
      <input type="radio" name="clock" id="c1"><input type="radio" name="clock" id="c2">
      <input type="radio" name="units" id="u1" checked style="display: none"><input type="radio" name="units" id="u2">
      <input type="radio" id="lone1"><input type="radio" id="lone2">
      <input type="checkbox" id="x1"><input type="checkbox" id="x2">`)
    expect(ids(focusables(b))).toEqual(['t2', 'c1', 'u2', 'lone1', 'lone2', 'x1', 'x2'])
  })
})

describe('nextFocus', () => {
  it('wraps inside the list', () => {
    expect(nextFocus([], null, false)).toBeUndefined()
    expect(nextFocus(['a', 'b', 'c'], 'c', false)).toBe('a')
    expect(nextFocus(['a', 'b', 'c'], 'a', true)).toBe('c')
    expect(nextFocus(['a', 'b', 'c'], 'b', true)).toBe('a')
    expect(nextFocus(['a', 'b', 'c'], null, false)).toBe('a')
    expect(nextFocus(['a', 'b', 'c'], null, true)).toBe('c')
  })

  it('goes on from an active element that isn’t a stop itself', () => {
    const items = ['a', 'c', 'e']
    // 'd' sits between 'c' and 'e'.
    const precedesD = (x: string) => x < 'd'
    expect(nextFocus(items, 'd', false, precedesD)).toBe('e')
    expect(nextFocus(items, 'd', true, precedesD)).toBe('c')
    // Before the first and after the last: wrap.
    expect(nextFocus(items, '0', true, (x) => x < '0')).toBe('e')
    expect(nextFocus(items, 'z', false, (x) => x < 'z')).toBe('a')
    expect(nextFocus(items, 'z', true, (x) => x < 'z')).toBe('e')
  })
})

describe('returnTarget', () => {
  it('takes the first candidate on the page and outside the box', () => {
    const b = box('<button id="inside">in</button>')
    const opener = box('<button id="opener">o</button>').firstElementChild
    const gone = document.createElement('button')
    const inside = b.querySelector('#inside')
    expect(returnTarget(b, [inside, gone, null, opener])).toBe(opener)
    expect(returnTarget(b, [inside, gone])).toBeUndefined()
    expect(returnTarget(null, [opener])).toBe(opener)
  })
})

/** A sheet: the hook on a box with a Close button and `children`. */
function Modal({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useModal(ref, onClose)
  return (
    <div ref={ref} role="dialog">
      <button type="button" onClick={onClose}>
        Close
      </button>
      {children}
    </div>
  )
}

/** A view that takes focus on mounting, like a search box's autoFocus. */
function Search() {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  return <input ref={input} aria-label="Search" />
}

const tab = (shiftKey = false) => fireEvent.keyDown(document, { key: 'Tab', shiftKey })
const focused = () => (document.activeElement as HTMLElement).getAttribute('aria-label') ?? document.activeElement?.textContent

describe('useModal', () => {
  it('Tab and Shift+Tab wrap through the stops only', () => {
    render(
      <Modal onClose={() => {}}>
        <button type="button" tabIndex={-1}>
          Row 2
        </button>
        <button type="button" style={{ display: 'none' }}>
          Filters
        </button>
        <fieldset>
          <label>
            <input type="radio" name="theme" aria-label="Light" />
          </label>
          <label>
            <input type="radio" name="theme" aria-label="Dark" defaultChecked />
          </label>
        </fieldset>
        <button type="button">Reset</button>
      </Modal>,
    )
    expect(focused(), 'the first stop on opening').toBe('Close')
    const walk = () => {
      tab()
      return focused()
    }
    expect([walk(), walk(), walk()]).toEqual(['Dark', 'Reset', 'Close'])
    tab(true)
    expect(focused()).toBe('Reset')
    // From an element Tab skips (a roving row), Tab goes on from there.
    act(() => screen.getByText('Row 2').focus())
    tab()
    expect(focused()).toBe('Dark')
    act(() => screen.getByText('Row 2').focus())
    tab(true)
    expect(focused()).toBe('Close')
  })

  it('closes on Escape', () => {
    const onClose = vi.fn()
    render(<Modal onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('gives focus back to the opener, also when a cached view took focus first', async () => {
    const View = lazy(() => Promise.resolve({ default: Search }))
    function Page() {
      const [open, setOpen] = useState(false)
      const close = useCallback(() => setOpen(false), [])
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Browse
          </button>
          {open && (
            <Modal onClose={close}>
              <Suspense fallback={null}>
                <View />
              </Suspense>
            </Modal>
          )}
        </>
      )
    }
    render(<Page />)
    const opener = screen.getByRole('button', { name: 'Browse' })
    for (const open of ['first (chunk loading)', 'second (cached)']) {
      act(() => opener.focus())
      fireEvent.click(opener)
      await screen.findByRole('textbox', { name: 'Search' })
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement, `${open} open: back on the opener`).toBe(opener)
    }
  })

  it('falls back to what was focused on mounting when the opener is gone', () => {
    // The status sheet's button opens Display settings and closes its own
    // sheet in the same update; that sheet gives focus back to its pill.
    function Page() {
      const [sheet, setSheet] = useState<'status' | 'display' | undefined>()
      const close = useCallback(() => setSheet(undefined), [])
      return (
        <>
          <button type="button" onClick={() => setSheet('status')}>
            Pill
          </button>
          {sheet === 'status' && (
            <Modal onClose={close}>
              <button type="button" onClick={() => setSheet('display')}>
                Display settings
              </button>
            </Modal>
          )}
          {sheet === 'display' && <Modal onClose={close} />}
        </>
      )
    }
    render(<Page />)
    const pill = screen.getByRole('button', { name: 'Pill' })
    // The status sheet was opened from the pill.
    act(() => pill.focus())
    fireEvent.click(pill)
    const show = screen.getByRole('button', { name: 'Display settings' })
    act(() => show.focus())
    fireEvent.click(show)
    expect(focused(), 'Display settings took focus').toBe('Close')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(pill)
  })
})
