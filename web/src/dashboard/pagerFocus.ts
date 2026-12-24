// The pager keeps its place when its pages are packed again (#713): resizing
// across the short class, or turning the phone, which draws the pager anew.
// The card to keep in view is the focused one, else the first card of the
// page shown; the focus goes back to the same control in that card.
import type { CardId } from './layout.ts'

/** Where the focus was: a card, and which of its controls. */
export interface FocusMark {
  card: CardId
  /** Its place among the card's controls; -1 for none of them (the card's body). */
  index: number
}

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]'

/** A card's controls. Not a tile body's scroll region: that comes and goes
 * with the bound (tileScroll.ts), which would shift every place after it. */
const controls = (slot: Element) =>
  [...slot.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => !e.classList.contains('tile-body-inner'))

/** The focused card in `root`, if the focus is in one. */
export function focusMark(root: Element | null): FocusMark | null {
  const active = document.activeElement
  if (!root || !(active instanceof HTMLElement) || !root.contains(active)) return null
  const slot = active.closest<HTMLElement>('[data-card]')
  if (!slot || !root.contains(slot)) return null
  return { card: slot.dataset.card as CardId, index: controls(slot).indexOf(active) }
}

/** Focus the control `mark` names again, if the focus was lost meanwhile:
 * it fell to the page, or is on a page that went inert (which the browser
 * takes away only later). Its card's first control stands in for one gone. */
export function refocus(root: Element | null, mark: FocusMark): void {
  const active = document.activeElement
  if (active && active !== document.body && !(root?.contains(active) && active.closest('[inert]'))) return
  const slot = root?.querySelector(`[data-card="${mark.card}"]`)
  if (!slot) return
  const list = controls(slot)
  const control = list[mark.index] ?? list[0]
  control?.focus()
}

/** What a pager hands the one drawn after it (a phone turned to another
 * device class): set as it goes, taken by the next, dropped when the
 * dashboard closes. */
export interface Handoff {
  card: CardId | null
  focus: FocusMark | null
}

let handoff: Handoff | null = null

export const leaveHandoff = (next: Handoff | null) => {
  handoff = next
}

export function takeHandoff(): Handoff | null {
  const h = handoff
  handoff = null
  return h
}
