// One shared 1 Hz clock for "12 s ago" and running call times. Only the leaf
// components that show a time subscribe, so each tick re-renders those few
// text nodes instead of the whole page (#62). The timer runs only while
// something is subscribed.
import { useSyncExternalStore } from 'react'

export const TICK_MS = 1000

let now = Date.now()
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()

function tick() {
  now = Date.now()
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void): () => void {
  if (listeners.size === 0) timer = setInterval(tick, TICK_MS)
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
    if (listeners.size === 0) clearInterval(timer)
  }
}

// While nothing is subscribed the stored time goes stale, so refresh it on
// read; whole seconds keep two reads in one render equal.
const getNow = () => {
  if (listeners.size === 0) now = Math.floor(Date.now() / TICK_MS) * TICK_MS
  return now
}

/** Current time in ms, refreshed every second while mounted. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, getNow)
}

const getMinute = () => Math.floor(getNow() / 60_000)

/** Whole minutes since the epoch: re-renders once a minute, not every tick
 * (the heartbeat bar, the Activity page's time range). */
export function useMinute(): number {
  return useSyncExternalStore(subscribe, getMinute)
}
