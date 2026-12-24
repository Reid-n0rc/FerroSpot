// The short class's page button (#713, docs/ux.md "Short screens"): the
// dashboard's pager tells the status bar its pages, and the bar's button
// turns them and starts *Edit layout*. Empty everywhere else, so the bar
// draws no button off the dashboard or above 500 px tall.
import { createStore } from '../store.ts'

export interface PageMenu {
  /** Each page's name, by its cards ("Modes & Networks"). */
  readonly titles: readonly string[]
  readonly current: number
  readonly editing: boolean
  go(page: number): void
  edit(on: boolean): void
}

export const pageMenu = createStore<PageMenu | null>(null)
