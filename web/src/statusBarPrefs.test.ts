// Per-browser status bar pill preferences (#186), on prefs/store.ts.
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createStatusBarPref,
  foldedCount,
  parseHidden,
  resetPills,
  serializeHidden,
  setPillShown,
  STATUS_BAR_KEY,
  statusBarPref,
  useHiddenPills,
} from './statusBarPrefs.ts'

afterEach(() => {
  act(() => resetPills())
  window.localStorage.clear()
})

describe('stored preferences', () => {
  it('reads only known pills, in bar order, and survives garbage', () => {
    expect(parseHidden(null)).toEqual([])
    expect(parseHidden('["dmr","nope",3,"freq","dmr"]')).toEqual(['freq', 'dmr'])
    expect(parseHidden('{"freq":true}')).toEqual([])
    expect(parseHidden('not json')).toEqual([])
  })

  it('saves in bar order and removes the key when all are shown', () => {
    expect(serializeHidden(['ysf', 'host'])).toBe('["host","ysf"]')
    expect(serializeHidden([])).toBeNull()
    const data = new Map<string, string>()
    const pref = createStatusBarPref(() => ({
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    }))
    pref.set(['ysf', 'live'])
    expect(data.get(STATUS_BAR_KEY)).toBe('["live","ysf"]')
    pref.set([])
    expect(data.has(STATUS_BAR_KEY)).toBe(false)
  })

  it('folds what the bar cannot show into +N per device class', () => {
    const all = ['freq', 'modem', 'dmr', 'ysf'] as const
    expect(foldedCount(all, 'phone')).toBe(4)
    expect(foldedCount(all, 'tablet')).toBe(3)
    expect(foldedCount(all, 'desktop')).toBe(0)
  })
})

describe('useHiddenPills', () => {
  it('applies a change at once, remembers it, and follows other tabs', () => {
    const { result, unmount } = renderHook(() => useHiddenPills())
    expect(result.current.size).toBe(0)
    act(() => setPillShown('freq', false))
    expect(result.current.has('freq')).toBe(true)
    expect(window.localStorage.getItem(STATUS_BAR_KEY)).toBe('["freq"]')
    act(() => setPillShown('freq', true))
    expect(result.current.size).toBe(0)

    // Another tab hid the DMR pill.
    window.localStorage.setItem(STATUS_BAR_KEY, '["dmr"]')
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'other' }))
    })
    expect(result.current.size).toBe(0)
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: STATUS_BAR_KEY }))
    })
    expect(result.current.has('dmr')).toBe(true)

    act(() => resetPills())
    expect(result.current.size).toBe(0)
    expect(window.localStorage.getItem(STATUS_BAR_KEY)).toBeNull()
    unmount()
  })

  it('still applies choices when the browser refuses storage', () => {
    const denied = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    try {
      const { result } = renderHook(() => useHiddenPills())
      act(() => setPillShown('host', false))
      expect(result.current.has('host')).toBe(true)
      expect(statusBarPref.get()).toEqual(['host'])
      act(() => resetPills())
      expect(result.current.size).toBe(0)
    } finally {
      denied.mockRestore()
    }
  })
})
