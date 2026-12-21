// The band plan the Radio page pairs frequencies from (#172, decision 40).
// The hotspot serves it (`GET /api/v1/config/band-plan`, built from
// `ferrospot-config`'s band_plan.rs), so the tables live in one place;
// `standardRx` here is the same rule as `band_plan::standard_rx`, checked
// against it case by case through `fixtures/band-plan-cases.json`.
import { getJson } from '../../api.ts'
import { t } from '../../i18n/index.ts'
import { getLocale } from '../../i18n/locale.ts'

export type Region = 'itu1' | 'itu2' | 'itu3'
export const REGIONS: readonly Region[] = ['itu1', 'itu2', 'itu3']

/** Which side of the transmit frequency the receive frequency lies. */
export type Direction = 'up' | 'down'

export interface Segment {
  tx_low_hz: number
  tx_high_hz: number
  offset_hz: number
  direction: Direction
  source: string
}

export interface DefaultOffset {
  offset_hz: number
  /** `null`: local option; receive goes above transmit unless that leaves the band. */
  direction: Direction | null
  source: string
}

export interface Band {
  name: string
  low_hz: number
  high_hz: number
  source: string
  segments: Segment[]
  default_offset: DefaultOffset | null
}

export type BandPlan = Readonly<Record<Region, { name: string; bands: Band[] }>>

export const isRegion = (v: unknown): v is Region => typeof v === 'string' && (REGIONS as readonly string[]).includes(v)

const num = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const dir = (v: unknown): v is Direction => v === 'up' || v === 'down'
const str = (v: unknown): v is string => typeof v === 'string'
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function segment(v: unknown): Segment | undefined {
  if (!obj(v) || !num(v.tx_low_hz) || !num(v.tx_high_hz) || !num(v.offset_hz) || !dir(v.direction) || !str(v.source)) return undefined
  return { tx_low_hz: v.tx_low_hz, tx_high_hz: v.tx_high_hz, offset_hz: v.offset_hz, direction: v.direction, source: v.source }
}

function band(v: unknown): Band | undefined {
  if (!obj(v) || !str(v.name) || !num(v.low_hz) || !num(v.high_hz) || !str(v.source) || !Array.isArray(v.segments)) return undefined
  const segments = v.segments.map(segment)
  if (segments.some((s) => s === undefined)) return undefined
  let default_offset: DefaultOffset | null = null
  const d = v.default_offset
  if (d !== null) {
    if (!obj(d) || !num(d.offset_hz) || !(d.direction === null || dir(d.direction)) || !str(d.source)) return undefined
    default_offset = { offset_hz: d.offset_hz, direction: d.direction, source: d.source }
  }
  return { name: v.name, low_hz: v.low_hz, high_hz: v.high_hz, source: v.source, segments: segments as Segment[], default_offset }
}

/** The plan as the hotspot sends it, or `undefined` if it isn't one. */
export function decodeBandPlan(v: unknown): BandPlan | undefined {
  if (!obj(v)) return undefined
  const out: Partial<Record<Region, { name: string; bands: Band[] }>> = {}
  for (const r of REGIONS) {
    const entry = v[r]
    if (!obj(entry) || !str(entry.name) || !Array.isArray(entry.bands)) return undefined
    const bands = entry.bands.map(band)
    if (bands.some((b) => b === undefined)) return undefined
    out[r] = { name: entry.name, bands: bands as Band[] }
  }
  return out as BandPlan
}

/** The band of `region` holding `hz`, if any. */
export const bandAt = (plan: BandPlan, region: Region, hz: number): Band | undefined =>
  plan[region].bands.find((b) => b.low_hz <= hz && hz <= b.high_hz)

export type Pair =
  | { ok: true; rx_hz: number; offset_hz: number; direction: Direction; band: Band }
  | { ok: false; error: 'outside' }
  | { ok: false; error: 'no_offset'; band: Band }
  | { ok: false; error: 'no_fit'; band: Band; offset_hz: number }

/** The standard receive frequency for transmitting on `tx` (band_plan.rs
 * `standard_rx`): the offset of the segment holding `tx`, else the band's,
 * in its direction, or the other one if that leaves the band. */
export function standardRx(plan: BandPlan, region: Region, tx: number): Pair {
  const b = bandAt(plan, region, tx)
  if (!b) return { ok: false, error: 'outside' }
  const s = b.segments.find((x) => x.tx_low_hz <= tx && tx <= x.tx_high_hz)
  const offset = s ? s.offset_hz : b.default_offset?.offset_hz
  if (offset === undefined) return { ok: false, error: 'no_offset', band: b }
  const first: Direction = (s ? s.direction : b.default_offset?.direction) ?? 'up'
  for (const d of [first, first === 'up' ? 'down' : 'up'] as const) {
    const rx = d === 'up' ? tx + offset : tx - offset
    if (rx >= 0 && b.low_hz <= rx && rx <= b.high_hz) return { ok: true, rx_hz: rx, offset_hz: offset, direction: d, band: b }
  }
  return { ok: false, error: 'no_fit', band: b, offset_hz: offset }
}

/** What the band check says about a pair (validate.rs `validate_band`):
 * which frequency is out, and the bands it could be in. */
export type BandProblem =
  | { field: 'tx' | 'rx'; problem: 'outside' }
  | { field: 'rx'; problem: 'other_band'; band: Band }

/** The band check of the config's frequencies: transmit in a band of the
 * region; on duplex, receive in the same band. Skipped without a region,
 * as on the server (NFR-12). */
export function bandProblems(plan: BandPlan, region: Region, duplex: boolean, tx: number | undefined, rx: number | undefined): BandProblem[] {
  const out: BandProblem[] = []
  const txBand = tx === undefined ? undefined : bandAt(plan, region, tx)
  if (tx !== undefined && !txBand) out.push({ field: 'tx', problem: 'outside' })
  if (duplex && rx !== undefined) {
    const rxBand = bandAt(plan, region, rx)
    if (!rxBand) out.push({ field: 'rx', problem: 'outside' })
    else if (txBand && rxBand !== txBand) out.push({ field: 'rx', problem: 'other_band', band: txBand })
  }
  return out
}

/** MHz the way radios show it: at least three decimals, more only when the
 * frequency needs them (`438.650`, `438.8125`), in the active locale. */
export function mhzText(hz: number): string {
  return format('mhz', (l) => new Intl.NumberFormat(l, { minimumFractionDigits: 3, maximumFractionDigits: 6, useGrouping: false })).format(hz / 1e6)
}

/** One formatter per kind and locale, made on first use. */
const formats = new Map<string, Intl.NumberFormat | Intl.ListFormat>()
function format<T extends Intl.NumberFormat | Intl.ListFormat>(key: string, make: (locale: string) => T): T {
  const k = `${key}|${getLocale()}`
  let f = formats.get(k) as T | undefined
  if (!f) formats.set(k, (f = make(getLocale())))
  return f
}

/** MHz for a text field: the same digits with a `.`, which the field reads
 * back in any locale (`438.650`). */
export function mhzInput(hz: number): string {
  const s = (hz / 1e6).toFixed(6).replace(/0+$/, '')
  const [whole, frac = ''] = s.split('.')
  return `${whole}.${frac.padEnd(3, '0')}`
}

/** An offset as radios show it: `600 kHz`, `5 MHz`, `7.6 MHz`. */
export function offsetText(hz: number): string {
  const f = (n: number) => format('offset', (l) => new Intl.NumberFormat(l, { maximumFractionDigits: 4, useGrouping: false })).format(n)
  return hz < 1e6 ? t('settings.unit.khzValue', { value: f(hz / 1e3) }) : t('settings.unit.mhzValue', { value: f(hz / 1e6) })
}

/** A band with its edges: `70 cm (420.000–450.000 MHz)`. */
export const bandText = (b: Band): string => t('settings.freq.band', { name: b.name, low: mhzText(b.low_hz), high: mhzText(b.high_hz) })

/** The region's bands as a list in the active locale. */
export function bandsText(plan: BandPlan, region: Region): string {
  return format('or', (l) => new Intl.ListFormat(l, { type: 'disjunction' })).format(plan[region].bands.map(bandText))
}

/** The plan from the hotspot, asked for once per page load; a failure is
 * forgotten, so *Try again* asks again. */
let cached: Promise<BandPlan> | undefined

export const BAND_PLAN_PATH = '/band-plan'

const decodeOrThrow = (v: unknown): BandPlan => {
  const plan = decodeBandPlan(v)
  if (!plan) throw new Error('not a band plan')
  return plan
}

/** `base` is the radio's config API (`configBase`, decision 32). */
export function loadBandPlan(base: string, force = false): Promise<BandPlan> {
  if (!cached || force) {
    cached = getJson(`${base}${BAND_PLAN_PATH}`, decodeOrThrow).catch((err: unknown) => {
      cached = undefined
      throw err
    })
  }
  return cached
}

/** Tests: forget the fetched plan. */
export function resetBandPlan(): void {
  cached = undefined
}
