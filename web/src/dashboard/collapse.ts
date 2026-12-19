// Collapsible dashboard cards (#260, docs/ux.md "Card anatomy"): which cards
// this browser keeps folded to their header row, and which open by
// themselves on a problem. One prefs-store key (#178), never on the hotspot.
import { useCallback, useState } from 'react'
import { createPref, usePref, type PrefStorage } from '../prefs/store.ts'
import { createStore, useStore } from '../store.ts'
import { CARD_IDS, type CardId } from './layout.ts'

export interface CardPrefs {
  /** Cards folded to their header row (with summary pills). */
  collapsed: CardId[]
  /** Cards that open by themselves while they show a problem, and fold
   * again once it clears ("Open on problems"). */
  openOnProblems: CardId[]
}

export const CARDS_KEY = 'ferrospot.dashboard.cards'

/** System health starts folded (one "All OK" line, as before #260); it and
 * Services open on a problem. */
export const CARD_DEFAULTS: Readonly<CardPrefs> = {
  collapsed: ['health'],
  openOnProblems: ['services', 'health'],
}

/** Cards that can show a problem, so "Open on problems" means something. */
export const PROBLEM_CARDS: readonly CardId[] = ['radio', 'modes', 'networks', 'services', 'health']

const isCard = (v: unknown): v is CardId => CARD_IDS.includes(v as CardId)

/** Known cards only, each once, in the cards' order (so equal sets compare equal). */
const cardSet = (v: unknown): CardId[] | undefined =>
  Array.isArray(v) ? CARD_IDS.filter((id) => v.filter(isCard).includes(id)) : undefined

/** A stored value, checked: a field that isn't a list keeps its default. */
export function parseCardPrefs(stored: string | null): CardPrefs {
  let data: unknown
  try {
    data = stored === null ? null : JSON.parse(stored)
  } catch {
    data = null
  }
  const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
  return {
    collapsed: cardSet(obj.collapsed) ?? [...CARD_DEFAULTS.collapsed],
    openOnProblems: cardSet(obj.openOnProblems) ?? [...CARD_DEFAULTS.openOnProblems],
  }
}

const same = (a: readonly CardId[], b: readonly CardId[]) => a.length === b.length && a.every((id) => b.includes(id))

/** Only the fields that differ from the defaults; nothing (remove the key) when none does. */
export function serializeCardPrefs(p: CardPrefs): string | null {
  const diff: Partial<CardPrefs> = {}
  if (!same(p.collapsed, CARD_DEFAULTS.collapsed)) diff.collapsed = cardSet(p.collapsed)
  if (!same(p.openOnProblems, CARD_DEFAULTS.openOnProblems)) diff.openOnProblems = cardSet(p.openOnProblems)
  return Object.keys(diff).length === 0 ? null : JSON.stringify(diff)
}

export const createCardPref = (storage?: () => PrefStorage) =>
  createPref({ key: CARDS_KEY, parse: parseCardPrefs, serialize: serializeCardPrefs, storage })

export const cardPref = createCardPref()

/** `list` with `id` in or out. */
export const toggled = (list: readonly CardId[], id: CardId, on: boolean): CardId[] =>
  CARD_IDS.filter((c) => (c === id ? on : list.includes(c)))

/** Counts Expand all / Collapse all, so a card that is open on a problem
 * follows them too (its fold is otherwise kept for the problem). */
export const allToggles = createStore(0)

/** Fold every card, or open every card (display settings, command palette). */
export function setAllCollapsed(collapsed: boolean, pref = cardPref): void {
  pref.set({ ...pref.get(), collapsed: collapsed ? [...CARD_IDS] : [] })
  allToggles.set(allToggles.get() + 1)
}

export interface CardCollapse {
  collapsed: boolean
  toggle: () => void
}

/** Whether card `id` is folded, and its toggle. While `problem` holds and
 * the card opens on problems, it shows open until the user folds it again
 * (for this problem only); once the problem clears it goes back to the
 * remembered state. Expand all / Collapse all apply to it too. */
export function useCardCollapse(id: CardId, problem = false, pref = cardPref): CardCollapse {
  const [prefs, set] = usePref(pref)
  const remembered = prefs.collapsed.includes(id)
  const auto = problem && prefs.openOnProblems.includes(id)
  // Set during render, not in an effect, so the old state is never painted.
  const all = useStore(allToggles, (n) => n)
  const [dismissed, setDismissed] = useState(false)
  const [seen, setSeen] = useState({ auto, all })
  if (seen.auto !== auto || seen.all !== all) {
    // A new problem opens the card; Expand all / Collapse all decide for a
    // card that is open on a problem too.
    setDismissed(seen.auto !== auto ? false : remembered)
    setSeen({ auto, all })
  }
  const collapsed = auto ? dismissed : remembered
  const toggle = useCallback(() => {
    if (auto) setDismissed(!collapsed)
    else set({ ...pref.get(), collapsed: toggled(pref.get().collapsed, id, !collapsed) })
  }, [auto, collapsed, id, pref, set])
  return { collapsed, toggle }
}
