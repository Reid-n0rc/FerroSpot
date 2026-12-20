import { describe, expect, it } from 'vitest'
import { wentPast } from './tab.ts'

describe('wentPast', () => {
  it('counts the stops between two, not the two', () => {
    expect(wentPast(3, 7, 5)).toBe(true)
    expect(wentPast(3, 7, 3)).toBe(false)
    expect(wentPast(3, 7, 7)).toBe(false)
    expect(wentPast(3, 7, 9)).toBe(false)
  })

  it('counts everything before the first stop from the start', () => {
    expect(wentPast(-1, 4, 0)).toBe(true)
    expect(wentPast(-1, 0, 0)).toBe(false)
  })

  it('goes round past the last stop to the first', () => {
    expect(wentPast(8, 2, 9)).toBe(true)
    expect(wentPast(8, 2, 1)).toBe(true)
    expect(wentPast(8, 2, 5)).toBe(false)
    expect(wentPast(8, 2, 8)).toBe(false)
    expect(wentPast(8, 2, 2)).toBe(false)
  })

  it('focus that stayed put went past nothing', () => {
    expect(wentPast(4, 4, 1)).toBe(false)
    expect(wentPast(4, 4, 9)).toBe(false)
  })
})
