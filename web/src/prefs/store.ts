// Per-browser preferences (#178): small values kept in localStorage, one key
// each, with no server state. Every screen that offers a "remember this on
// this device" choice (the theme, the display settings, the status bar's
// hidden pills) builds on `createPref`, so they all share the same rules:
//
// - A stored value is checked by the pref's `parse`, so a missing, old or
//   hand-edited value falls back to the default instead of breaking a page.
// - Storage can throw (disabled, private mode, full): the choice then still
//   applies to this page, it just isn't remembered.
// - Every component reading a pref re-renders when it changes, in this tab
//   (one store per pref) and in other tabs (the `storage` event).
import { useCallback, useSyncExternalStore } from 'react'

export type PrefStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface PrefOptions<T> {
  /** The localStorage key, `ferrospot.<name>`. */
  key: string
  /** The value for what is stored (`null` when nothing is). Must not throw
   * for any string: return the default for anything it doesn't accept. */
  parse: (stored: string | null) => T
  /** What to store for `value`, or `null` to remove the key (the default). */
  serialize: (value: T) => string | null
  /** Where to keep it; the page's localStorage unless a test passes one. */
  storage?: () => PrefStorage
}

export interface Pref<T> {
  readonly key: string
  get(): T
  set(next: T): void
  subscribe(fn: () => void): () => void
}

const pageStorage = () => window.localStorage

/** A preference kept under `key`; see the top of this file. */
export function createPref<T>({ key, parse, serialize, storage = pageStorage }: PrefOptions<T>): Pref<T> {
  const listeners = new Set<() => void>()
  let raw: string | null | undefined
  let value: T
  /** Storage refused a write: keep this page's choice instead of reading back. */
  let memoryOnly = false

  /** Re-read the stored value; parse again only when the text changed, so
   * an object pref keeps its identity while nothing changed. */
  const refresh = (): boolean => {
    if (memoryOnly && raw !== undefined) return false
    let next: string | null
    try {
      next = storage().getItem(key)
    } catch {
      next = null
    }
    if (raw !== undefined && next === raw) return false
    raw = next
    value = parse(next)
    return true
  }

  const onStorage = (e: StorageEvent) => {
    // `key` is null when another tab clears all storage.
    if ((e.key === key || e.key === null) && refresh()) listeners.forEach((fn) => fn())
  }

  return {
    key,
    get() {
      // Nothing listens to the storage event while unsubscribed.
      if (listeners.size === 0 || raw === undefined) refresh()
      return value
    },
    set(next) {
      const text = serialize(next)
      try {
        const s = storage()
        if (text === null) s.removeItem(key)
        else s.setItem(key, text)
        memoryOnly = false
      } catch {
        memoryOnly = true
      }
      raw = text
      value = next
      listeners.forEach((fn) => fn())
    },
    subscribe(fn) {
      if (listeners.size === 0) {
        refresh()
        window.addEventListener('storage', onStorage)
      }
      listeners.add(fn)
      return () => {
        if (!listeners.delete(fn)) return
        if (listeners.size === 0) {
          window.removeEventListener('storage', onStorage)
          // Read storage again on the next use.
          memoryOnly = false
        }
      }
    },
  }
}

/** A pref's value and its setter; re-renders when it changes anywhere. */
export function usePref<T>(pref: Pref<T>): [T, (next: T) => void] {
  const value = useSyncExternalStore(pref.subscribe, pref.get)
  const set = useCallback((next: T) => pref.set(next), [pref])
  return [value, set]
}

/** `parse` for a JSON object pref: the stored object's fields, each checked
 * by `fields` (a stored field that fails its check keeps the default), over
 * `defaults`. Unknown fields are dropped. */
export function parseJsonPref<T extends object>(
  stored: string | null,
  defaults: T,
  fields: { [K in keyof T]: (v: unknown) => v is T[K] },
): T {
  if (stored === null) return defaults
  let data: unknown
  try {
    data = JSON.parse(stored)
  } catch {
    return defaults
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return defaults
  const out = { ...defaults }
  for (const k of Object.keys(fields) as (keyof T)[]) {
    const v = (data as Record<PropertyKey, unknown>)[k]
    if (Object.hasOwn(data, k) && fields[k](v)) out[k] = v
  }
  return out
}

/** `serialize` for a JSON object pref: only the fields that differ from
 * `defaults`, or `null` (remove the key) when none does. */
export function serializeJsonPref<T extends object>(value: T, defaults: T): string | null {
  const diff = Object.fromEntries(
    Object.entries(value).filter(([k, v]) => !Object.is(v, defaults[k as keyof T])),
  )
  return Object.keys(diff).length === 0 ? null : JSON.stringify(diff)
}

/** A check for `parseJsonPref`: one of `allowed`. */
export const oneOf =
  <V>(allowed: readonly V[]) =>
  (v: unknown): v is V =>
    allowed.includes(v as V)
