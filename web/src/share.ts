// Structural sharing between live-feed frames (#154). The server sends the
// whole snapshot after every change, and each frame decodes into new objects,
// so without this every memoised card, row and calculation runs again on every
// frame even when its part of the snapshot is unchanged. `shareSnapshot` keeps
// the previous frame's objects wherever the new frame has equal values, so
// `memo` and `useMemo` skip unchanged work. What is shown does not change:
// only which object holds an equal value. Pure, unit-tested (share.test.ts).
import type { Call, Snapshot } from './feed.ts'

/** Deep equality for decoded JSON values (objects, arrays, primitives). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const bb = b as unknown[]
    return a.length === bb.length && a.every((v, i) => sameValue(v, bb[i]))
  }
  const ak = Object.keys(a)
  const bk = Object.keys(b)
  if (ak.length !== bk.length) return false
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  return ak.every((k) => Object.hasOwn(bo, k) && sameValue(ao[k], bo[k]))
}

/** Calls of `next`, each replaced by an equal call of `prev` where there is
 * one; `prev` itself when nothing changed. New calls arrive at the front, so
 * calls are matched by start time and caller, not by position. */
export function shareCalls(prev: readonly Call[], next: Call[]): Call[] {
  const byKey = new Map<string, Call[]>()
  for (const c of prev) {
    const k = `${c.started}|${c.from}`
    const list = byKey.get(k)
    if (list) list.push(c)
    else byKey.set(k, [c])
  }
  const out = next.map((c) => byKey.get(`${c.started}|${c.from}`)?.find((p) => sameValue(p, c)) ?? c)
  return out.length === prev.length && out.every((c, i) => c === prev[i]) ? (prev as Call[]) : out
}

/** `next`, reusing `prev`'s objects for every part that is equal; `prev`
 * itself when the whole frame is equal. */
export function shareSnapshot(prev: Snapshot | undefined, next: Snapshot): Snapshot {
  if (prev === undefined) return next
  const shared: Snapshot = {
    ...next,
    last_heard: shareCalls(prev.last_heard, next.last_heard),
    services: sameValue(prev.services, next.services) ? prev.services : next.services,
  }
  const keys = Object.keys(shared) as (keyof Snapshot)[]
  const unchanged =
    keys.length === Object.keys(prev).length &&
    keys.every((k) => Object.hasOwn(prev, k) && Object.is(prev[k], shared[k]))
  return unchanged ? prev : shared
}
