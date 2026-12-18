// The external store, selector hook, shallow equality and structural sharing
// behind the per-card feed slices (#35).
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createStore, shallowEqual, share, useStore } from './store.ts'

describe('createStore', () => {
  it('notifies on a change, not on the same value', () => {
    const s = createStore(1)
    const fn = vi.fn()
    s.subscribe(fn)
    s.set(1)
    expect(fn).not.toHaveBeenCalled()
    s.set(2)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(s.get()).toBe(2)
  })

  it('starts with the first subscriber and stops with the last, once', () => {
    const stop = vi.fn()
    const start = vi.fn(() => stop)
    const s = createStore(0, start)
    const off1 = s.subscribe(() => {})
    const off2 = s.subscribe(() => {})
    expect(start).toHaveBeenCalledTimes(1)
    off1()
    off1() // a second call for the same subscriber changes nothing
    expect(stop).not.toHaveBeenCalled()
    off2()
    expect(stop).toHaveBeenCalledTimes(1)
    s.subscribe(() => {})()
    expect(start).toHaveBeenCalledTimes(2)
    expect(stop).toHaveBeenCalledTimes(2)
  })

  it('works without a start hook', () => {
    const s = createStore('a')
    const off = s.subscribe(() => {})
    off()
    expect(s.get()).toBe('a')
  })
})

describe('useStore', () => {
  it('re-renders only when the selection changes by the equality given', () => {
    const s = createStore({ a: 1, b: 1 })
    const selectA = (v: { a: number }) => ({ a: v.a })
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useStore(s, selectA, shallowEqual)
    })
    const first = result.current
    expect(first).toEqual({ a: 1 })
    act(() => s.set({ a: 1, b: 2 }))
    expect(renders).toBe(1)
    expect(result.current).toBe(first)
    act(() => s.set({ a: 2, b: 2 }))
    expect(renders).toBe(2)
    expect(result.current).toEqual({ a: 2 })
  })

  it('compares with Object.is by default', () => {
    const s = createStore({ n: 1 })
    const selectN = (v: { n: number }) => v.n
    const { result } = renderHook(() => useStore(s, selectN))
    act(() => s.set({ n: 3 }))
    expect(result.current).toBe(3)
  })
})

describe('shallowEqual', () => {
  it('compares one level deep', () => {
    const x = {}
    expect(shallowEqual(1, 1)).toBe(true)
    expect(shallowEqual(NaN, NaN)).toBe(true)
    expect(shallowEqual(1, 2)).toBe(false)
    expect(shallowEqual(null, {})).toBe(false)
    expect(shallowEqual({}, null)).toBe(false)
    expect(shallowEqual(1, {})).toBe(false)
    expect(shallowEqual({ a: x }, { a: x })).toBe(true)
    expect(shallowEqual({ a: {} }, { a: {} })).toBe(false)
    expect(shallowEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(shallowEqual({ a: 1, b: undefined }, { a: 1, c: undefined })).toBe(false)
    expect(shallowEqual([1, x], [1, x])).toBe(true)
    expect(shallowEqual([1], { 0: 1 })).toBe(false)
  })
})

describe('share', () => {
  it('keeps the previous object when all is equal', () => {
    const prev = { a: [1, { b: 2 }], c: 'x' }
    expect(share(prev, structuredClone(prev))).toBe(prev)
  })

  it('keeps unchanged parts and replaces changed ones', () => {
    const prev = { calls: [{ id: 1 }, { id: 2 }], services: { a: 't1' } }
    const next = share(prev, { calls: [{ id: 1 }, { id: 2 }], services: { a: 't2' } })
    expect(next).not.toBe(prev)
    expect(next.calls).toBe(prev.calls)
    expect(next.services).not.toBe(prev.services)
    expect(next.services).toEqual({ a: 't2' })
  })

  it('shares array elements by position, and notices length and key changes', () => {
    const a = { id: 1 }
    const grown = share([a], [{ id: 1 }, { id: 2 }])
    expect(grown[0]).toBe(a)
    expect(grown).toHaveLength(2)
    const prev = { a: 1, b: 2 }
    expect(share(prev, { a: 1 })).toEqual({ a: 1 })
    expect(share(prev, { a: 1 })).not.toBe(prev)
    const renamed = share(prev, { a: 1, c: 2 })
    expect(renamed).toEqual({ a: 1, c: 2 })
    expect(renamed).not.toBe(prev)
  })

  it('takes the next value when the kinds differ', () => {
    expect(share({ a: 1 }, [1])).toEqual([1])
    expect(share([1], { a: 1 })).toEqual({ a: 1 })
    expect(share(undefined, { a: 1 })).toEqual({ a: 1 })
    expect(share('x', 'y')).toBe('y')
    const d = new Date(0)
    expect(share(new Date(0), d)).toBe(d)
    const same = { a: 1 }
    expect(share(same, same)).toBe(same)
  })
})
