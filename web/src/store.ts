// A tiny external store (#35): state outside React, read through
// `useSyncExternalStore` with a selector, so a component re-renders only when
// the part it selected changes. No dependency: this, `share` and `query.ts`
// replace a state or query library (decision 22's bundle budget).
import { useMemo, useSyncExternalStore } from 'react'

export interface Store<T> {
  get(): T
  set(next: T): void
  subscribe(fn: () => void): () => void
}

/** A store holding `initial`. `onFirst` runs when the first subscriber
 * arrives and its return value when the last one leaves. */
export function createStore<T>(initial: T, onFirst?: () => () => void): Store<T> {
  let state = initial
  const listeners = new Set<() => void>()
  let stop: (() => void) | undefined
  return {
    get: () => state,
    set(next) {
      if (Object.is(next, state)) return
      state = next
      listeners.forEach((fn) => fn())
    },
    subscribe(fn) {
      listeners.add(fn)
      if (listeners.size === 1) stop = onFirst?.()
      return () => {
        // A second call for the same subscriber must not stop the store.
        if (!listeners.delete(fn)) return
        if (listeners.size === 0) {
          const s = stop
          stop = undefined
          s?.()
        }
      }
    },
  }
}

/** The selected part of `store`. The component re-renders only when
 * `isEqual(previous, next)` is false; while it holds, the previous selection
 * is returned unchanged, so memoised children keep their props. */
export function useStore<T, S>(
  store: Pick<Store<T>, 'get' | 'subscribe'>,
  select: (state: T) => S,
  isEqual: (a: S, b: S) => boolean = Object.is,
): S {
  const getSelection = useMemo(() => {
    let has = false
    let lastState: T
    let lastSel: S
    return () => {
      const state = store.get()
      if (has && Object.is(state, lastState)) return lastSel
      const next = select(state)
      lastState = state
      if (!has || !isEqual(lastSel, next)) lastSel = next
      has = true
      return lastSel
    }
  }, [store, select, isEqual])
  return useSyncExternalStore(store.subscribe, getSelection)
}

/** Equal by `Object.is`, or arrays / plain objects whose own entries are
 * (one level deep). */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every(
    (k) => Object.hasOwn(b, k) && Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  )
}

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype

/** Structural sharing for decoded JSON: `next`, with every part that deep-
 * equals the same part of `prev` replaced by `prev`'s object. A new frame
 * that changes one service's time keeps the calls list's identity, so a
 * selector over the calls sees no change. Returns `prev` when all is equal. */
export function share<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next
  if (Array.isArray(prev) && Array.isArray(next)) {
    const out = next.map((v, i) => share(prev[i], v))
    return (out.length === prev.length && out.every((v, i) => Object.is(v, prev[i])) ? prev : out) as T
  }
  if (isPlain(prev) && isPlain(next)) {
    const out: Record<string, unknown> = {}
    let same = Object.keys(prev).length === Object.keys(next).length
    for (const [k, v] of Object.entries(next)) {
      out[k] = Object.hasOwn(prev, k) ? share(prev[k], v) : v
      same &&= Object.hasOwn(prev, k) && Object.is(out[k], prev[k])
    }
    return (same ? prev : out) as T
  }
  return next
}
