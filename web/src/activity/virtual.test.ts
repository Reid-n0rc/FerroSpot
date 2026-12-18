import { describe, expect, it } from 'vitest'
import { moveFocus, OVERSCAN, rowWindow } from './virtual.ts'

const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i)

describe('rowWindow', () => {
  it('draws the rows in view and the overscan, and sizes the whole list', () => {
    // 1000 rows of 50 px, view 500 px tall, scrolled 2000 px in: rows 40–49 in view.
    const w = rowWindow(1000, 50, 2000, 500)
    expect(w.indices).toEqual(range(40 - OVERSCAN, 50 + OVERSCAN))
    expect(w.height).toBe(50_000)
  })

  it('clamps at both ends', () => {
    expect(rowWindow(5, 50, 0, 500).indices).toEqual(range(0, 5))
    expect(rowWindow(100, 50, 4800, 500).indices).toEqual(range(96 - OVERSCAN, 100))
  })

  it('draws the first rows while the list starts below the view', () => {
    expect(rowWindow(100, 50, -300, 500, undefined, 0).indices).toEqual(range(0, 4))
    expect(rowWindow(100, 50, -900, 500, undefined, 0).indices).toEqual([])
  })

  it('always draws the pinned (focused) row', () => {
    expect(rowWindow(100, 50, 0, 100, 80, 0).indices).toEqual([0, 1, 80])
    expect(rowWindow(100, 50, 2000, 100, 3, 0).indices).toEqual([3, 40, 41])
    // Already in view, or outside the list: nothing extra.
    expect(rowWindow(100, 50, 0, 100, 1, 0).indices).toEqual([0, 1])
    expect(rowWindow(100, 50, 0, 100, 100, 0).indices).toEqual([0, 1])
    expect(rowWindow(100, 50, 0, 100, -1, 0).indices).toEqual([0, 1])
  })

  it('survives a row height of zero', () => {
    expect(rowWindow(3, 0, 0, 10).height).toBe(3)
  })
})

describe('moveFocus', () => {
  it('moves by one, a page, or to either end, within the list', () => {
    expect(moveFocus('ArrowDown', 3, 10, 4)).toBe(4)
    expect(moveFocus('ArrowUp', 3, 10, 4)).toBe(2)
    expect(moveFocus('ArrowUp', 0, 10, 4)).toBe(0)
    expect(moveFocus('ArrowDown', 9, 10, 4)).toBe(9)
    expect(moveFocus('PageDown', 3, 10, 4)).toBe(7)
    expect(moveFocus('PageDown', 8, 10, 4)).toBe(9)
    expect(moveFocus('PageUp', 3, 10, 4)).toBe(0)
    expect(moveFocus('PageDown', 3, 10, 0)).toBe(4)
    expect(moveFocus('Home', 7, 10, 4)).toBe(0)
    expect(moveFocus('End', 2, 10, 4)).toBe(9)
  })

  it('leaves other keys and an empty list alone', () => {
    expect(moveFocus('Enter', 3, 10, 4)).toBeUndefined()
    expect(moveFocus('toString', 3, 10, 4)).toBeUndefined()
    expect(moveFocus('ArrowDown', 0, 0, 4)).toBeUndefined()
  })
})
