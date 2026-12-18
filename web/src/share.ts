// Keyed structural sharing for the calls list (#154). `share` (store.ts, #35)
// pairs array items by position, which suits every part of a frame but the
// calls: a new call arrives at the front, every older call moves down one
// place, and compared by position none of them is equal any more. Each would
// become a new object, so every memoised call row would draw again (two
// clock() formats and a reconcile per row) on every call that starts or ends.
// Here each call is matched with an equal call of the previous frame by start
// time and caller instead. What is shown does not change: only which object
// holds an equal value. Pure, unit-tested (share.test.ts).
import type { Call, Snapshot } from './feed.ts'
import { share } from './store.ts'

/** Calls of `next`, each replaced by an equal call of `prev` where there is
 * one; `prev` itself when nothing changed. */
export function shareCalls(prev: readonly Call[], next: Call[]): Call[] {
  const byKey = new Map<string, Call[]>()
  for (const c of prev) {
    const k = `${c.started}|${c.from}`
    const list = byKey.get(k)
    if (list) list.push(c)
    else byKey.set(k, [c])
  }
  const out = next.map((c) => byKey.get(`${c.started}|${c.from}`)?.find((p) => share(p, c) === p) ?? c)
  return out.length === prev.length && out.every((c, i) => c === prev[i]) ? (prev as Call[]) : out
}

/** `share(prev, next)`, with the calls matched by `shareCalls`. */
export function shareSnapshot(prev: Snapshot | undefined, next: Snapshot): Snapshot {
  const shared = share(prev, next)
  if (prev === undefined || shared === prev) return shared
  const calls = shareCalls(prev.last_heard, next.last_heard)
  return calls === shared.last_heard ? shared : { ...shared, last_heard: calls }
}
