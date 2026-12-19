// Noise reduction for call lists (#178, docs/ux.md "Activity page"): hide
// kerchunks, put the live call on top, and fold the list to one row per
// station. Pure, unit-tested; the dashboard card and `/activity` share it.
import type { Call } from '../feed.ts'
import { isActive } from '../format.ts'

/** A kerchunk: a finished call shorter than `thresholdS` seconds, a key-up
 * to check the hotspot rather than a call. A late entry is never one (its
 * duration misses the start), nor is an active call. 0 turns this off. */
export function isKerchunk(c: Call, thresholdS: number): boolean {
  return thresholdS > 0 && !c.late_entry && c.duration_s !== undefined && c.duration_s < thresholdS
}

/** The callsign a station is grouped by: upper case, without what a radio
 * adds after `-` or `/` (YSF sends `N0CALL-DEREK` from the radio and
 * `N0CALL` from the network). Only for grouping; rows show what was sent. */
export function stationCall(from: string): string {
  const call = from.trim().toUpperCase()
  const base = call.split(/[-/]/, 1)[0]!
  return base === '' ? call : base
}

/** One station on one mode: what "latest per station" groups by. */
export const stationKey = (c: Call): string => `${c.mode}|${stationCall(c.from) || String(c.from_id ?? '')}`

/** Active calls first (the live row), each group keeping its order. */
export function liveFirst<T>(items: readonly T[], call: (item: T) => Call): T[] {
  const live = items.filter((i) => isActive(call(i)))
  return live.length === 0 ? [...items] : [...live, ...items.filter((i) => !isActive(call(i)))]
}

export interface Station<T> {
  /** The station's newest item (its live call when it has one). */
  latest: T
  /** Its items in the list. */
  count: number
}

/** One entry per station (`stationKey`), in the order of each station's
 * newest item. `items` is newest first, as history keeps it. */
export function latestPerStation<T>(items: readonly T[], call: (item: T) => Call): Station<T>[] {
  const byKey = new Map<string, Station<T>>()
  for (const item of items) {
    const c = call(item)
    const key = stationKey(c)
    const seen = byKey.get(key)
    if (seen === undefined) byKey.set(key, { latest: item, count: 1 })
    else {
      seen.count++
      // A call still on air outranks a newer-looking finished one (clock skew).
      if (isActive(c) && !isActive(call(seen.latest))) seen.latest = item
    }
  }
  return [...byKey.values()]
}
