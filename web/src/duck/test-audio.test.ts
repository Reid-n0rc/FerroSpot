import { describe, expect, it } from 'vitest'
import { OfflineAudio } from './test-audio.ts'

describe('the offline audio renderer', () => {
  it('automates a parameter like Web Audio: holds, ramps, then holds until a later set', () => {
    const c = new OfflineAudio(10, 10)
    const g = c.createGain().gain
    g.setValueAtTime(1, 0.1)
    g.linearRampToValueAtTime(3, 0.3)
    g.exponentialRampToValueAtTime(12, 0.5)
    g.setValueAtTime(5, 0.8)
    expect(g.at(0.05)).toBe(1)
    expect(g.at(0.2)).toBeCloseTo(2)
    expect(g.at(0.4)).toBeCloseTo(6)
    // Between the ramp's end and the later set, the ramp's value holds.
    expect(g.at(0.6)).toBe(12)
    expect(g.at(0.9)).toBe(5)
  })
})
