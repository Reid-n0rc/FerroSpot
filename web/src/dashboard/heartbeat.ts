// The Activity card's heartbeat bar: the last hour as one-minute slots,
// coloured by mode, empty when quiet (docs/ux.md, "Dashboard"). Pure, unit-tested.
import type { Call } from '../feed.ts'

export interface Heartbeat {
  /** Oldest first; the mode heard most in that minute, or `null` when quiet. */
  slots: (string | null)[]
  /** Calls per mode in the window, most first. */
  byMode: [string, number][]
  total: number
  /** The bar in words, for screen readers. */
  summary: string
}

const MINUTE = 60_000

/** Bucket `calls` (newest first, as in the snapshot) into `minutes` slots
 * ending at `now`. Within a minute the most frequent mode wins; on a tie, the
 * most recent call's. Calls with an unparseable or future start are skipped. */
export function heartbeat(calls: readonly Call[], now: number, minutes = 60): Heartbeat {
  const perSlot: Map<string, number>[] = Array.from({ length: minutes }, () => new Map())
  const byMode = new Map<string, number>()
  let total = 0
  for (const c of calls) {
    const age = now - Date.parse(c.started)
    if (!(age >= 0 && age < minutes * MINUTE)) continue
    // In range by the check above.
    const slot = perSlot[minutes - 1 - Math.floor(age / MINUTE)]!
    slot.set(c.mode, (slot.get(c.mode) ?? 0) + 1)
    byMode.set(c.mode, (byMode.get(c.mode) ?? 0) + 1)
    total++
  }
  // Map keeps insertion order (newest call first), so `>` keeps the newest on a tie.
  const slots = perSlot.map((m) => {
    let best: string | null = null
    let n = 0
    for (const [mode, count] of m) {
      if (count > n) {
        best = mode
        n = count
      }
    }
    return best
  })
  const modes = [...byMode].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const span = minutes === 60 ? 'the last hour' : `the last ${minutes} minutes`
  const summary =
    total === 0
      ? `No calls in ${span}`
      : `${total} ${total === 1 ? 'call' : 'calls'} in ${span}, ${modes.map(([m, n]) => `${n} ${m}`).join(', ')}`
  return { slots, byMode: modes, total, summary }
}
