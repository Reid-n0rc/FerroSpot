// Shared behaviour of modal surfaces (sheets, the command palette): Escape
// closes, Tab stays inside, and focus returns to where it was on close.
import { useEffect, useState, type RefObject } from 'react'

// Candidates only: `focusables` drops the ones Tab skips (#478).
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]'

/** Whether `el` is drawn: not `display: none` (itself or above), nor in a
 * closed <details>. `.focus()` does nothing on an element that isn't. */
export function isRendered(el: HTMLElement): boolean {
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true })
  return el.getClientRects().length > 0
}

const isRadio = (el: HTMLElement): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === 'radio'

/** The Tab stops inside `box`, in document order: shown, not `[hidden]` or
 * `inert`, not `tabindex="-1"` (a roving row), and one per radio group
 * (its checked radio, or its first while none is). */
export function focusables(box: ParentNode, rendered: (el: HTMLElement) => boolean = isRendered): HTMLElement[] {
  const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden], [inert]') && rendered(el),
  )
  const stop = new Map<string, HTMLInputElement>()
  for (const el of all) {
    if (!isRadio(el) || !el.name) continue
    const kept = stop.get(el.name)
    if (!kept || (el.checked && !kept.checked)) stop.set(el.name, el)
  }
  return all.filter((el) => !isRadio(el) || !el.name || stop.get(el.name) === el)
}

/** The element Tab should move to from `active`, wrapping inside `items`.
 * `precedes(item)` says whether `item` comes before `active`, for an
 * `active` that isn't a Tab stop itself (a roving row, a heading), so Tab
 * goes on from where it is. */
export function nextFocus<T>(
  items: readonly T[],
  active: T | null,
  back: boolean,
  precedes?: (item: T) => boolean,
): T | undefined {
  if (items.length === 0) return undefined
  const i = active === null ? -1 : items.indexOf(active)
  if (i === -1 && precedes) {
    const next = items.findIndex((item) => !precedes(item))
    const at = next === -1 ? items.length : next
    return back ? items[at === 0 ? items.length - 1 : at - 1] : items[at === items.length ? 0 : at]
  }
  if (back) return items[i <= 0 ? items.length - 1 : i - 1]
  return items[i === -1 || i === items.length - 1 ? 0 : i + 1]
}

/** Where focus goes back to on close: the first of `candidates` still on
 * the page and outside `box`. */
export function returnTarget(
  box: HTMLElement | null,
  candidates: readonly (Element | null)[],
): HTMLElement | undefined {
  return candidates.find(
    (el): el is HTMLElement => el instanceof HTMLElement && el.isConnected && !box?.contains(el),
  )
}

/** While mounted: focus `initial` (or the first focusable), trap Tab, close
 * on Escape, and restore the previous focus on unmount. */
export function useModal(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  initial?: RefObject<HTMLElement | null>,
): void {
  // The opener, taken on the first render: a child's effects and autofocus
  // run before this hook's effect, so by then focus can be inside already
  // (a lazy view that is cached mounts in the same commit, #478).
  const [opener] = useState(() => document.activeElement)
  useEffect(() => {
    // The fallback when the opener has gone (the status sheet that opened
    // Display settings closes as it opens).
    const before = document.activeElement
    const box = ref.current
    const stops = () => (box ? focusables(box) : [])
    ;(initial?.current ?? stops()[0])?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        const active = document.activeElement as HTMLElement | null
        const inside = !!active && !!box?.contains(active)
        const precedes = (el: HTMLElement) => !!(el.compareDocumentPosition(active!) & Node.DOCUMENT_POSITION_FOLLOWING)
        nextFocus(stops(), active, e.shiftKey, inside ? precedes : undefined)?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      returnTarget(box, [opener, before])?.focus()
    }
  }, [ref, onClose, initial, opener])
}
