// The Radio page's band plan (#172): the web's `standardRx` against the
// server's `band_plan::standard_rx`, case by case (both fixtures come from
// `UPDATE_GOLDEN=1 cargo test -p ferrospot-config`), plus the band check and
// the words.
import { afterEach, describe, expect, it, vi } from 'vitest'
import cases from '../../fixtures/band-plan-cases.json'
import served from '../../fixtures/band-plan.json'
import {
  bandAt,
  bandProblems,
  bandsText,
  bandText,
  decodeBandPlan,
  isRegion,
  loadBandPlan,
  mhzInput,
  mhzText,
  offsetText,
  resetBandPlan,
  standardRx,
  type Region,
} from './bandPlan.ts'

const plan = decodeBandPlan(served)!
const MHZ = 1_000_000

type Want = { rx_hz: number; direction: string; offset_hz: number; band: string } | { error: string; band?: string; offset_hz?: number }

afterEach(() => {
  vi.unstubAllGlobals()
  resetBandPlan()
})

describe('standardRx', () => {
  it('pairs every frequency exactly as the server does', () => {
    expect(plan).toBeDefined()
    expect(cases.length).toBeGreaterThan(300)
    for (const [region, tx, want] of cases as [Region, number, Want][]) {
      const got = standardRx(plan, region, tx)
      const shape = got.ok
        ? { rx_hz: got.rx_hz, direction: got.direction, offset_hz: got.offset_hz, band: got.band.name }
        : got.error === 'outside'
          ? { error: 'outside' }
          : got.error === 'no_offset'
            ? { error: 'no_offset', band: got.band.name }
            : { error: 'no_fit', band: got.band.name, offset_hz: got.offset_hz }
      expect(shape, `${region} ${tx}`).toEqual(want)
    }
  })

  it('follows each region and band', () => {
    const rx = (r: Region, tx: number) => {
      const p = standardRx(plan, r, tx)
      return p.ok ? [p.rx_hz, p.direction] : p.error
    }
    // Region 2, 70 cm: 5 MHz, receive above unless that leaves the band
    // (the Pi 5 test bed transmits on 433.650).
    expect(rx('itu2', 433.65 * MHZ)).toEqual([438.65 * MHZ, 'up'])
    expect(rx('itu2', 449 * MHZ)).toEqual([444 * MHZ, 'down'])
    // 2 m: 600 kHz below, the United States' 147 MHz pairs above.
    expect(rx('itu2', 146.94 * MHZ)).toEqual([146.34 * MHZ, 'down'])
    expect(rx('itu2', 147.21 * MHZ)).toEqual([147.81 * MHZ, 'up'])
    // 1.25 m and 33 cm.
    expect(rx('itu2', 224.5 * MHZ)).toEqual([222.9 * MHZ, 'down'])
    expect(rx('itu2', 915 * MHZ)).toBe('no_fit')
    // Region 1: 7.6 MHz on 70 cm outputs, none for 433.650; 600 kHz on 2 m.
    expect(rx('itu1', 438.65 * MHZ)).toEqual([431.05 * MHZ, 'down'])
    expect(rx('itu1', 433.65 * MHZ)).toBe('no_offset')
    expect(rx('itu1', 145.6 * MHZ)).toEqual([145 * MHZ, 'down'])
    expect(rx('itu1', 147 * MHZ)).toBe('outside')
    // Region 3 lists no repeater pairs.
    expect(rx('itu3', 438.8 * MHZ)).toBe('no_offset')
    expect(rx('itu3', 224 * MHZ)).toBe('outside')
  })
})

describe('bandProblems', () => {
  it('needs transmit in a band, and on duplex receive in the same one', () => {
    expect(bandProblems(plan, 'itu2', true, 433.65 * MHZ, 438.65 * MHZ)).toEqual([])
    expect(bandProblems(plan, 'itu2', false, 438.75 * MHZ, undefined)).toEqual([])
    expect(bandProblems(plan, 'itu2', false, 470 * MHZ, undefined)).toEqual([{ field: 'tx', problem: 'outside' }])
    expect(bandProblems(plan, 'itu2', true, 433.65 * MHZ, 470 * MHZ)).toEqual([{ field: 'rx', problem: 'outside' }])
    const cross = bandProblems(plan, 'itu2', true, 146.52 * MHZ, 438 * MHZ)
    expect(cross).toEqual([{ field: 'rx', problem: 'other_band', band: bandAt(plan, 'itu2', 146.52 * MHZ) }])
    // 445 MHz is 70 cm in Region 2 but not in Region 1.
    expect(bandProblems(plan, 'itu1', false, 445 * MHZ, undefined)).toEqual([{ field: 'tx', problem: 'outside' }])
    expect(bandProblems(plan, 'itu2', true, undefined, undefined)).toEqual([])
  })
})

describe('decodeBandPlan', () => {
  it('reads what the server sends and refuses anything else', () => {
    expect(plan.itu2.name).toBe('ITU Region 2')
    expect(plan.itu2.bands.map((b) => b.name)).toEqual(['2 m', '1.25 m', '70 cm', '33 cm', '23 cm'])
    expect(plan.itu2.bands[2]!.default_offset).toEqual(expect.objectContaining({ offset_hz: 5 * MHZ, direction: null }))
    const bad = (mutate: (v: Record<string, any>) => void) => {
      const v = structuredClone(served) as Record<string, any>
      mutate(v)
      return decodeBandPlan(v)
    }
    expect(decodeBandPlan(null)).toBeUndefined()
    expect(decodeBandPlan([])).toBeUndefined()
    expect(bad((v) => delete v.itu3)).toBeUndefined()
    expect(bad((v) => (v.itu1.bands = 'x'))).toBeUndefined()
    expect(bad((v) => (v.itu1.bands[0].low_hz = -1))).toBeUndefined()
    expect(bad((v) => (v.itu1.bands[0].segments[0].direction = 'sideways'))).toBeUndefined()
    expect(bad((v) => (v.itu1.bands[0].default_offset.direction = 'x'))).toBeUndefined()
    expect(bad((v) => (v.itu1.bands[0].default_offset = 5))).toBeUndefined()
    expect(bad((v) => (v.itu1.bands[0].segments = [null]))).toBeUndefined()
    expect(bad((v) => (v.itu1.bands = [null]))).toBeUndefined()
    expect(isRegion('itu2')).toBe(true)
    expect(isRegion('itu4')).toBe(false)
    expect(isRegion(2)).toBe(false)
  })
})

describe('words', () => {
  it('shows MHz with three decimals, more only when needed (#344)', () => {
    expect(mhzText(438_650_000)).toBe('438.650')
    expect(mhzText(438_812_500)).toBe('438.8125')
    expect(mhzText(1_297_000_001)).toBe('1297.000001')
    expect(mhzInput(438_650_000)).toBe('438.650')
    expect(mhzInput(145_787_500)).toBe('145.7875')
    expect(mhzInput(144_000_000)).toBe('144.000')
    expect(offsetText(600_000)).toBe('600 kHz')
    expect(offsetText(5_000_000)).toBe('5 MHz')
    expect(offsetText(7_600_000)).toBe('7.6 MHz')
    expect(bandText(plan.itu2.bands[2]!)).toBe('70 cm (420.000–450.000 MHz)')
    expect(bandsText(plan, 'itu1')).toBe('2 m (144.000–146.000 MHz), 70 cm (430.000–440.000 MHz), or 23 cm (1240.000–1300.000 MHz)')
  })
})

describe('loadBandPlan', () => {
  it('asks the radio once, and again after a failure', async () => {
    const urls: string[] = []
    let ok = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url)
        return ok ? new Response(JSON.stringify(served), { status: 200 }) : new Response('{}', { status: 200 })
      }),
    )
    await expect(loadBandPlan('/api/v1/config')).rejects.toThrow(/could not read/)
    ok = true
    const a = await loadBandPlan('/api/v1/config')
    const b = await loadBandPlan('/api/v1/config')
    expect(a).toBe(b)
    expect(urls).toEqual(['/api/v1/config/band-plan', '/api/v1/config/band-plan'])
    await loadBandPlan('/api/v1/config', true)
    expect(urls).toHaveLength(3)
  })
})
