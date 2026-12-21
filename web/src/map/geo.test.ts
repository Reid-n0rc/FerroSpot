import { describe, expect, it } from 'vitest'
import type { Call, StationPosition } from '../feed.ts'
import {
  bearingDeg,
  compassPoint,
  distanceKm,
  escapeHtml,
  inWindow,
  nextTileState,
  stationKey,
  stationsFrom,
} from './geo.ts'

const STL = { lat: 38.627, lon: -90.1994 }
const CHI = { lat: 41.8781, lon: -87.6298 }

describe('distance and bearing', () => {
  it('measures the great circle, in km', () => {
    expect(distanceKm(STL, CHI)).toBeCloseTo(422.1, 0)
    expect(distanceKm(STL, STL)).toBe(0)
    // A quarter of the way round the globe, pole to equator.
    expect(distanceKm({ lat: 90, lon: 0 }, { lat: 0, lon: 0 })).toBeCloseTo(10007.5, 0)
    // Antipodes: half the way round, without NaN from rounding.
    expect(distanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 180 })).toBeCloseTo(20015.1, 0)
  })

  it('gives the initial bearing in whole degrees from north', () => {
    expect(bearingDeg(STL, CHI)).toBe(30)
    expect(bearingDeg(CHI, STL)).toBe(212)
    expect(bearingDeg({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBe(0)
    expect(bearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBe(90)
    expect(bearingDeg({ lat: 0, lon: 0 }, { lat: -1, lon: 0 })).toBe(180)
    expect(bearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: -1 })).toBe(270)
    // Just west of north rounds to 0, never 360.
    expect(bearingDeg({ lat: 0, lon: 0 }, { lat: 1, lon: -0.001 })).toBe(0)
  })

  it('names the nearest of 16 compass points', () => {
    expect([0, 11, 12, 33, 45, 90, 180, 202, 270, 337, 349, 359].map(compassPoint)).toEqual([
      'n',
      'n',
      'nne',
      'nne',
      'ne',
      'e',
      's',
      'ssw',
      'w',
      'nnw',
      'n',
      'n',
    ])
  })
})

const at = (from: string, t: number, extra: Partial<StationPosition> = {}): StationPosition => ({
  from,
  mode: 'DMR',
  lat: 38,
  lon: -90,
  t,
  ...extra,
})

const call = (from: string, started: string, extra: Partial<Call> = {}): Call => ({
  mode: 'YSF',
  source: 'rf',
  from,
  to: 'ALL',
  started,
  state: 'end',
  ...extra,
})

describe('the stations', () => {
  it('knows a station by DMR ID, else by callsign', () => {
    expect(stationKey({ from: 'N0CALL', from_id: 1234567 })).toBe('#1234567')
    expect(stationKey({ from: 'N0CALL' })).toBe('N0CALL')
  })

  it("takes the history's positions and the live calls' newer ones, newest first", () => {
    const history = [at('N1CALL', 2000, { from_id: 7, name: 'Ann' }), at('N2CALL', 1000), at('N2CALL', 500)]
    const got = stationsFrom(history, [
      // Newer than the history: replaces it, keeps the name it had.
      call('N1CALL', new Date(2_500_000).toISOString(), { from_id: 7, duration_s: 4, position: { lat: 1, lon: 2 } }),
      // Older than the history: ignored.
      call('N2CALL', new Date(100_000).toISOString(), { position: { lat: 3, lon: 4 } }),
      // A new station, with its own name.
      call('N3CALL', new Date(1_500_000).toISOString(), { name: 'Bo', position: { lat: 5, lon: 6 } }),
      // No position, or a start time that won't parse: nothing.
      call('N4CALL', new Date(3_000_000).toISOString()),
      call('N5CALL', 'soon', { position: { lat: 7, lon: 8 } }),
    ])
    expect(got).toEqual([
      { from: 'N1CALL', from_id: 7, name: 'Ann', mode: 'YSF', lat: 1, lon: 2, t: 2504 },
      { from: 'N3CALL', name: 'Bo', mode: 'YSF', lat: 5, lon: 6, t: 1500 },
      at('N2CALL', 1000),
    ])
  })

  it('keeps the window', () => {
    const list = [at('A', 10_000), at('B', 10_000 - 3600), at('C', 10_000 - 3601)]
    expect(inWindow(list, 10_000_000, 1).map((p) => p.from)).toEqual(['A', 'B'])
  })
})

describe('the tiles', () => {
  it('shows the attribution as text, never markup', () => {
    expect(escapeHtml(`© <b>"OSM" & 'co'</b>`)).toBe('© &#60;b&#62;&#34;OSM&#34; &#38; &#39;co&#39;&#60;/b&#62;')
  })

  it('is offline only when tiles fail and none has loaded', () => {
    expect(nextTileState('loading', 'error')).toBe('offline')
    expect(nextTileState('offline', 'load')).toBe('ok')
    expect(nextTileState('ok', 'error')).toBe('ok')
    expect(nextTileState('loading', 'load')).toBe('ok')
  })
})
