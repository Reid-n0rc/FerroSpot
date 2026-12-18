// Shared behaviour of modal surfaces (sheets, the command palette): Escape
// closes, Tab stays inside, and focus returns to where it was on close.
import { useEffect, type RefObject } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** The element Tab should move to from `active`, wrapping inside `items`. */
export function nextFocus<T>(items: readonly T[], active: T | null, back: boolean): T | undefined {
  if (items.length === 0) return undefined
  const i = active === null ? -1 : items.indexOf(active)
  if (back) return items[i <= 0 ? items.length - 1 : i - 1]
  return items[i === -1 || i === items.length - 1 ? 0 : i + 1]
}

/** While mounted: focus `initial` (or the first focusable), trap Tab, close
 * on Escape, and restore the previous focus on unmount. */
export function useModal(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  initial?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const box = ref.current
    const focusables = () => [...(box?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
    ;(initial?.current ?? focusables()[0])?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        nextFocus(focusables(), document.activeElement as HTMLElement | null, e.shiftKey)?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      before?.focus()
    }
  }, [ref, onClose, initial])
}
