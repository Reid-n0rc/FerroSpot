// The Activity card's heartbeat bar: the last hour as one-minute slots,
// coloured by mode, empty when quiet (docs/ux.md, "Dashboard"). Pure, unit-tested.
import type { Call } from '../feed.ts'

export interface Heartbeat {
  /** Oldest first; the mode heard most in that minute, or `null` when quiet. */
  slots: (string | null)[]
  /** Per slot: every call in it was a kerchunk (`isShort`), drawn dimmed. */
  dim: boolean[]
  /** Calls per mode in the window, most first. */
  byMode: [string, number][]
  total: number
  /** Kerchunks among `total`: still counted, only dimmed (#178). */
  short: number
  /** The bar in words, for screen readers. */
  summary: string
}

const MINUTE = 60_000

/** Bucket `calls` (newest first, as in the snapshot) into `minutes` slots
 * ending at `now`. Within a minute the most frequent mode wins; on a tie, the
 * most recent call's. Calls with an unparseable or future start are skipped.
 * `isShort` marks kerchunks: a slot holding only those is dimmed. */
export function heartbeat(
  calls: readonly Call[],
  now: number,
  minutes = 60,
  isShort: (c: Call) => boolean = () => false,
): Heartbeat {
  const perSlot: Map<string, number>[] = Array.from({ length: minutes }, () => new Map())
  const longIn: boolean[] = Array.from({ length: minutes }, () => false)
  const byMode = new Map<string, number>()
  let total = 0
  let short = 0
  for (const c of calls) {
    const age = now - Date.parse(c.started)
    if (!(age >= 0 && age < minutes * MINUTE)) continue
    // In range by the check above.
    const i = minutes - 1 - Math.floor(age / MINUTE)
    const slot = perSlot[i]!
    slot.set(c.mode, (slot.get(c.mode) ?? 0) + 1)
    if (isShort(c)) short++
    else longIn[i] = true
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
  const shortText = short === 0 ? '' : ` (${short} short ${short === 1 ? 'key-up' : 'key-ups'})`
  const summary =
    total === 0
      ? `No calls in ${span}`
      : `${total} ${total === 1 ? 'call' : 'calls'} in ${span}, ${modes.map(([m, n]) => `${n} ${m}`).join(', ')}${shortText}`
  const dim = slots.map((m, i) => m !== null && !longIn[i])
  return { slots, dim, byMode: modes, total, short, summary }
}
