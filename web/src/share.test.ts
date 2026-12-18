// Structural sharing between live-feed frames (#154).
import { describe, expect, it } from 'vitest'
import type { Call, Snapshot } from './feed.ts'
import { sameValue, shareCalls, shareSnapshot } from './share.ts'

const call = (over: Partial<Call> = {}): Call => ({
  mode: 'DMR',
  source: 'rf',
  slot: 2,
  from: 'N0CALL',
  to: 'TG 91',
  started: '2026-12-18T10:00:00Z',
  duration_s: 4.2,
  state: 'end',
  ...over,
})

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  connected: true,
  mode: 'DMR',
  modem_open: true,
  services: { 'mmdvm-host': '2026-12-18T10:00:00Z' },
  last_heard: [call()],
  ...over,
})

/** A fresh copy, as a newly decoded frame would be. */
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

describe('sameValue', () => {
  it('compares primitives, arrays and objects by value', () => {
    expect(sameValue(1, 1)).toBe(true)
    expect(sameValue(Number.NaN, Number.NaN)).toBe(true)
    expect(sameValue('a', 'b')).toBe(false)
    expect(sameValue(null, {})).toBe(false)
    expect(sameValue({}, null)).toBe(false)
    expect(sameValue(1, {})).toBe(false)
    expect(sameValue([1, [2, { a: 3 }]], [1, [2, { a: 3 }]])).toBe(true)
    expect(sameValue([1, 2], [1, 2, 3])).toBe(false)
    expect(sameValue([1, 2], [1, 3])).toBe(false)
    expect(sameValue([], {})).toBe(false)
    expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true)
    expect(sameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(sameValue({ a: 1, b: 2 }, { a: 1, c: 2 })).toBe(false)
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false)
  })
})

describe('shareCalls', () => {
  it('returns the previous list when every call is equal', () => {
    const prev = [call(), call({ from: 'K1ABC', started: '2026-12-18T09:59:00Z' })]
    expect(shareCalls(prev, copy(prev))).toBe(prev)
  })

  it('keeps equal calls when a new one arrives at the front', () => {
    const prev = [call(), call({ from: 'K1ABC', started: '2026-12-18T09:59:00Z' })]
    const fresh = call({ from: 'W1AW', started: '2026-12-18T10:01:00Z', state: 'start' })
    const next = shareCalls(prev, [fresh, ...copy(prev)])
    expect(next).not.toBe(prev)
    expect(next[0]).toBe(fresh)
    expect(next[1]).toBe(prev[0])
    expect(next[2]).toBe(prev[1])
  })

  it('takes the new object for a call that changed', () => {
    const prev = [call({ state: 'start' })]
    const ended = call()
    const next = shareCalls(prev, [ended])
    expect(next[0]).toBe(ended)
    expect(next).not.toBe(prev)
  })

  it('matches repeats of the same caller and second to equal calls only', () => {
    const a = call({ mode: 'DMR' })
    const { slot: _slot, ...b } = call({ mode: 'YSF' })
    const next = shareCalls([a, b], copy([b, a]))
    expect(next[0]).toBe(b)
    expect(next[1]).toBe(a)
  })

  it('returns a new list when calls drop off the end', () => {
    const prev = [call(), call({ from: 'K1ABC' })]
    const next = shareCalls(prev, copy(prev.slice(0, 1)))
    expect(next).toEqual([prev[0]])
    expect(next[0]).toBe(prev[0])
    expect(next).not.toBe(prev)
  })
})

describe('shareSnapshot', () => {
  it('takes the first frame as it is', () => {
    const next = snap()
    expect(shareSnapshot(undefined, next)).toBe(next)
  })

  it('returns the previous snapshot for an equal frame', () => {
    const prev = snap()
    expect(shareSnapshot(prev, copy(prev))).toBe(prev)
  })

  it('keeps the unchanged calls when only a service timestamp moves', () => {
    const prev = snap()
    const frame = copy(prev)
    frame.services['mmdvm-host'] = '2026-12-18T10:00:05Z'
    const next = shareSnapshot(prev, frame)
    expect(next).not.toBe(prev)
    expect(next.last_heard).toBe(prev.last_heard)
    expect(next.services).toBe(frame.services)
    expect(next).toEqual(frame)
  })

  it('keeps the services when only the calls change', () => {
    const prev = snap()
    const frame = copy(prev)
    frame.last_heard.unshift(call({ from: 'W1AW', started: '2026-12-18T10:01:00Z' }))
    const next = shareSnapshot(prev, frame)
    expect(next.services).toBe(prev.services)
    expect(next.last_heard[1]).toBe(prev.last_heard[0])
    expect(next).toEqual(frame)
  })

  it('sees a changed, added or removed top-level field', () => {
    const prev = snap()
    expect(shareSnapshot(prev, { ...copy(prev), mode: 'YSF' })).toEqual({ ...prev, mode: 'YSF' })
    const added = { ...copy(prev), ysf_link: 'FCS00290' }
    expect(shareSnapshot(prev, added)).toEqual(added)
    const removed = copy(prev)
    delete removed.modem_open
    const next = shareSnapshot(prev, removed)
    expect(next).not.toBe(prev)
    expect(next).toEqual(removed)
    // Same number of fields, but a different one.
    const swapped = copy(prev) as Partial<Snapshot>
    delete swapped.modem_open
    const other = { ...swapped, ysf_link: 'FCS00290' } as Snapshot
    expect(shareSnapshot(prev, other)).toEqual(other)
  })
})
