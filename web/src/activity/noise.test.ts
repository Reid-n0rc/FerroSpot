// Noise reduction (#178): kerchunks, station grouping and the live row.
import { describe, expect, it } from 'vitest'
import type { Call } from '../feed.ts'
import { isKerchunk, latestPerStation, liveFirst, stationCall, stationKey } from './noise.ts'

const call = (over: Partial<Call>): Call => ({
  mode: 'YSF',
  source: 'rf',
  from: 'N0CALL',
  to: 'DEMO',
  started: '2026-12-19T12:00:00Z',
  duration_s: 4,
  state: 'end',
  ...over,
})
const id = (c: Call) => c

describe('isKerchunk', () => {
  it('is a finished call under the threshold, never a late entry or an active call', () => {
    expect(isKerchunk(call({ duration_s: 0.3 }), 1.5)).toBe(true)
    expect(isKerchunk(call({ duration_s: 1.5 }), 1.5)).toBe(false)
    expect(isKerchunk(call({ duration_s: 0.3, late_entry: true }), 1.5)).toBe(false)
    expect(isKerchunk(call({ duration_s: undefined, state: 'start' }), 1.5)).toBe(false)
    expect(isKerchunk(call({ duration_s: 0.3 }), 0)).toBe(false)
  })
})

describe('stationCall / stationKey', () => {
  it('groups YSF suffixes with the bare callsign, per mode', () => {
    expect(stationCall('NZ0P-DEREK')).toBe('NZ0P')
    expect(stationCall(' nz0p/m ')).toBe('NZ0P')
    expect(stationCall('NZ0P')).toBe('NZ0P')
    expect(stationCall('-ODD')).toBe('-ODD')
    expect(stationKey(call({ from: 'NZ0P-DEREK' }))).toBe(stationKey(call({ from: 'NZ0P', source: 'network' })))
    expect(stationKey(call({ mode: 'DMR', from: 'NZ0P' }))).not.toBe(stationKey(call({ from: 'NZ0P' })))
    expect(stationKey(call({ mode: 'DMR', from: '', from_id: 3100 }))).toBe('DMR|3100')
    expect(stationKey(call({ from: '' }))).toBe('YSF|')
  })
})

describe('liveFirst', () => {
  it('moves active calls to the top, keeping the order of both groups', () => {
    const a = call({ from: 'A' })
    const b = call({ from: 'B', state: 'start', duration_s: undefined })
    const c = call({ from: 'C' })
    expect(liveFirst([a, b, c], id).map((x) => x.from)).toEqual(['B', 'A', 'C'])
    const none = [a, c]
    expect(liveFirst(none, id)).toEqual(none)
    expect(liveFirst(none, id)).not.toBe(none)
  })
})

describe('latestPerStation', () => {
  it('keeps each station newest call with a count, in order', () => {
    const list = [
      call({ from: 'NZ0P-DEREK', started: '2026-12-19T12:05:00Z' }),
      call({ from: 'K0DEMO', started: '2026-12-19T12:04:00Z' }),
      call({ from: 'NZ0P', source: 'network', started: '2026-12-19T12:03:00Z' }),
      call({ from: 'NZ0P', mode: 'DMR', started: '2026-12-19T12:02:00Z' }),
    ]
    const out = latestPerStation(list, id)
    expect(out.map((s) => [s.latest.from, s.latest.mode, s.count])).toEqual([
      ['NZ0P-DEREK', 'YSF', 2],
      ['K0DEMO', 'YSF', 1],
      ['NZ0P', 'DMR', 1],
    ])
  })

  it('prefers a call still on air over a finished one', () => {
    const live = call({ started: '2026-12-19T12:00:00Z', state: 'start', duration_s: undefined })
    const out = latestPerStation([call({ started: '2026-12-19T12:01:00Z' }), live, call({})], id)
    expect(out).toEqual([{ latest: live, count: 3 }])
  })
})
