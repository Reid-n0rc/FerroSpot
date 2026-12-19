// The shared per-browser pref store (#178): parse and fall back, write and
// forget, survive broken storage, and follow other tabs.
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPref, oneOf, parseJsonPref, serializeJsonPref, usePref, type PrefStorage } from './store.ts'

/** In-memory Storage; `broken` makes reads or writes throw, like disabled storage. */
function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  const state = { readFails: false, writeFails: false }
  const fail = () => {
    throw new DOMException('denied', 'SecurityError')
  }
  const storage: PrefStorage = {
    getItem: (k) => (state.readFails ? fail() : (data.get(k) ?? null)),
    setItem: (k, v) => (state.writeFails ? fail() : void data.set(k, v)),
    removeItem: (k) => (state.writeFails ? fail() : void data.delete(k)),
  }
  return { data, state, storage }
}

const KEY = 'ferrospot.test'
const flag = (s: ReturnType<typeof fakeStorage>) =>
  createPref<boolean>({
    key: KEY,
    parse: (v) => v === 'on',
    serialize: (v) => (v ? 'on' : null),
    storage: () => s.storage,
  })

afterEach(() => {
  window.localStorage.clear()
})

describe('createPref', () => {
  it('reads, writes and forgets the default', () => {
    const s = fakeStorage({ [KEY]: 'on' })
    const pref = flag(s)
    expect(pref.key).toBe(KEY)
    expect(pref.get()).toBe(true)
    pref.set(false)
    expect(s.data.has(KEY)).toBe(false)
    expect(pref.get()).toBe(false)
    pref.set(true)
    expect(s.data.get(KEY)).toBe('on')
  })

  it('reads storage again while nothing listens, and keeps an unchanged value', () => {
    const s = fakeStorage()
    const pref = createPref<{ n: number }>({
      key: KEY,
      parse: (v) => ({ n: Number(v ?? 0) }),
      serialize: (v) => String(v.n),
      storage: () => s.storage,
    })
    const first = pref.get()
    expect(pref.get()).toBe(first)
    s.data.set(KEY, '3')
    expect(pref.get()).toEqual({ n: 3 })
  })

  it('treats unreadable storage as empty and keeps a choice it could not save', () => {
    const s = fakeStorage({ [KEY]: 'on' })
    s.state.readFails = true
    const pref = flag(s)
    expect(pref.get()).toBe(false)
    s.state.readFails = false
    s.state.writeFails = true
    pref.set(true)
    // Not saved, but this page keeps it instead of reading storage back.
    s.data.delete(KEY)
    expect(pref.get()).toBe(true)
    s.state.writeFails = false
    pref.set(false)
    expect(pref.get()).toBe(false)
  })

  it('notifies subscribers, follows other tabs, and stops listening when the last one leaves', () => {
    const s = fakeStorage()
    const pref = flag(s)
    const fn = vi.fn()
    const stop = pref.subscribe(fn)
    pref.set(true)
    expect(fn).toHaveBeenCalledTimes(1)

    s.data.set(KEY, 'other')
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }))
    expect(fn).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }))
    expect(fn).toHaveBeenCalledTimes(2)
    expect(pref.get()).toBe(false)
    // The same text again changes nothing.
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    expect(fn).toHaveBeenCalledTimes(2)

    stop()
    stop()
    s.data.set(KEY, 'on')
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }))
    expect(fn).toHaveBeenCalledTimes(2)
    expect(pref.get()).toBe(true)
  })

  it('forgets a failed write when the last subscriber leaves', () => {
    const s = fakeStorage()
    const pref = flag(s)
    const stop = pref.subscribe(() => {})
    s.state.writeFails = true
    pref.set(true)
    expect(pref.get()).toBe(true)
    stop()
    expect(pref.get()).toBe(false)
  })

  it('uses the page storage by default', () => {
    const pref = createPref<string>({ key: KEY, parse: (v) => v ?? 'none', serialize: (v) => v })
    pref.set('x')
    expect(window.localStorage.getItem(KEY)).toBe('x')
  })
})

describe('usePref', () => {
  it('re-renders every reader when the pref changes', () => {
    const pref = flag(fakeStorage())
    const a = renderHook(() => usePref(pref))
    const b = renderHook(() => usePref(pref))
    expect(a.result.current[0]).toBe(false)
    act(() => a.result.current[1](true))
    expect(a.result.current[0]).toBe(true)
    expect(b.result.current[0]).toBe(true)
  })
})

describe('JSON object prefs', () => {
  const DEFAULTS = { size: 'm' as 'm' | 'l', n: 1 }
  const FIELDS = { size: oneOf(['m', 'l'] as const), n: oneOf([1, 2]) }

  it('takes each valid field over the defaults and drops the rest', () => {
    expect(parseJsonPref(null, DEFAULTS, FIELDS)).toBe(DEFAULTS)
    expect(parseJsonPref('{"size":"l","n":2}', DEFAULTS, FIELDS)).toEqual({ size: 'l', n: 2 })
    expect(parseJsonPref('{"size":"xl","n":2,"x":1}', DEFAULTS, FIELDS)).toEqual({ size: 'm', n: 2 })
    for (const junk of ['{', '[]', 'null', '3', '"s"']) {
      expect(parseJsonPref(junk, DEFAULTS, FIELDS)).toBe(DEFAULTS)
    }
    // Inherited members are not fields.
    expect(parseJsonPref('{}', { toString: 'x' }, { toString: (v): v is string => typeof v === 'function' })).toEqual({
      toString: 'x',
    })
  })

  it('stores only what differs from the defaults', () => {
    expect(serializeJsonPref(DEFAULTS, DEFAULTS)).toBeNull()
    expect(serializeJsonPref({ ...DEFAULTS, n: 2 }, DEFAULTS)).toBe('{"n":2}')
  })
})
