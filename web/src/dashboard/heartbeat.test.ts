import { describe, expect, it } from 'vitest'
import type { Call } from '../feed.ts'
import { heartbeat } from './heartbeat.ts'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')

/** A call that started `min` minutes (and `s` seconds) before NOW. */
const call = (mode: string, min: number, s = 0): Call => ({
  mode,
  source: 'rf',
  from: 'N0CALL',
  to: 'TG 91',
  started: new Date(NOW - min * 60_000 - s * 1000).toISOString(),
  state: 'end',
})

describe('heartbeat', () => {
  it('has 60 empty one-minute slots when quiet', () => {
    const hb = heartbeat([], NOW)
    expect(hb.slots).toHaveLength(60)
    expect(hb.slots.every((s) => s === null)).toBe(true)
    expect(hb.total).toBe(0)
    expect(hb.summary).toBe('No calls in the last hour')
  })

  it('puts each call in its minute, newest at the end', () => {
    const hb = heartbeat([call('DMR', 0, 10), call('YSF', 5), call('DMR', 59, 30)], NOW)
    expect(hb.slots[59]).toBe('DMR')
    expect(hb.slots[54]).toBe('YSF')
    expect(hb.slots[0]).toBe('DMR')
    expect(hb.slots.filter(Boolean)).toHaveLength(3)
  })

  it('skips calls older than the window, in the future or with a bad time', () => {
    const bad = { ...call('DMR', 1), started: 'nope' }
    const hb = heartbeat([call('DMR', 60), call('DMR', -1), bad], NOW)
    expect(hb.total).toBe(0)
  })

  it('colours a minute by its most frequent mode, the newest call winning a tie', () => {
    // Newest first, as in the snapshot.
    const tie = heartbeat([call('YSF', 3, 5), call('DMR', 3, 40)], NOW)
    expect(tie.slots[56]).toBe('YSF')
    const most = heartbeat([call('YSF', 3, 5), call('DMR', 3, 20), call('DMR', 3, 40)], NOW)
    expect(most.slots[56]).toBe('DMR')
  })

  it('summarises the hour for screen readers, most used mode first', () => {
    const calls = [
      ...Array.from({ length: 9 }, (_, i) => call('DMR', i * 2)),
      ...Array.from({ length: 3 }, (_, i) => call('YSF', i * 2 + 1)),
    ]
    const hb = heartbeat(calls, NOW)
    expect(hb.summary).toBe('12 calls in the last hour, 9 DMR, 3 YSF')
    expect(hb.byMode).toEqual([
      ['DMR', 9],
      ['YSF', 3],
    ])
    expect(heartbeat([call('M17', 1)], NOW).summary).toBe('1 call in the last hour, 1 M17')
    expect(heartbeat([call('YSF', 1), call('DMR', 2)], NOW).byMode.map(([m]) => m)).toEqual(['DMR', 'YSF'])
  })

  it('supports other window lengths', () => {
    const hb = heartbeat([call('DMR', 2)], NOW, 10)
    expect(hb.slots).toHaveLength(10)
    expect(hb.summary).toBe('1 call in the last 10 minutes, 1 DMR')
  })

  it('dims minutes that had only kerchunks and still counts them (#178)', () => {
    const short = (c: Call) => (c.duration_s ?? 99) < 1.5
    const k = (min: number) => ({ ...call('DMR', min), duration_s: 0.3 })
    const hb = heartbeat([k(0), { ...call('DMR', 0, 20), duration_s: 5 }, k(3), k(3)], NOW, 60, short)
    expect(hb.slots[59]).toBe('DMR')
    expect(hb.dim[59]).toBe(false)
    expect(hb.dim[56]).toBe(true)
    expect(hb.dim[0]).toBe(false)
    expect(hb.total).toBe(4)
    expect(hb.short).toBe(3)
    expect(hb.summary).toBe('4 calls in the last hour, 4 DMR (3 short key-ups)')
    expect(heartbeat([k(1)], NOW, 60, short).summary).toBe('1 call in the last hour, 1 DMR (1 short key-up)')
    expect(heartbeat([k(1)], NOW).dim[58]).toBe(false)
  })
})
