// The Satellites card's old display setting (#284: Open, Folded or Hidden,
// in `ferrospot.display`) becomes the card's place in the layout once the
// card joins it (#296 part B): Hidden hides it in the desktop layout, Folded
// folds it. The setting is then dropped. Runs once per browser: after it the
// field is gone.
import { DISPLAY_KEY } from '../prefs/display.ts'
import { cardPref, toggled } from './collapse.ts'
import { loadLayout, saveLayout } from './layout.ts'

type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function migrateSatellitesPref(storage: Storage_ = window.localStorage, cards = cardPref): void {
  let data: unknown
  try {
    const raw = storage.getItem(DISPLAY_KEY)
    if (raw === null) return
    data = JSON.parse(raw)
  } catch {
    return
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data) || !Object.hasOwn(data, 'satellites')) return
  const { satellites, ...rest } = data as Record<string, unknown>
  if (satellites === 'hidden') {
    const layout = loadLayout(storage)
    if (!layout.hidden.includes('satellites')) saveLayout(storage, { ...layout, hidden: [...layout.hidden, 'satellites'] })
  } else if (satellites === 'folded') {
    const prefs = cards.get()
    cards.set({ ...prefs, collapsed: toggled(prefs.collapsed, 'satellites', true) })
  }
  try {
    if (Object.keys(rest).length === 0) storage.removeItem(DISPLAY_KEY)
    else storage.setItem(DISPLAY_KEY, JSON.stringify(rest))
  } catch {
    // Not remembered: it runs again next time, to the same effect.
  }
}
