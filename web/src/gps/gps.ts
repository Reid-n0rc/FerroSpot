// GPS from gpsd (#284, decision 67): the typed stream's `gps` data
// (`crates/ferrospot/src/gps.rs`), checked, kept in a small store of its own
// (so a `gps` event re-renders only what shows GPS), and turned into what
// System health and the Satellites card show. Pure apart from the store.
import { fixed } from '../format.ts'
import { t } from '../i18n/index.ts'
import type { Status } from '../status.ts'
import { createStore, useStore } from '../store.ts'

export type FixMode = 'none' | '2d' | '3d'
export type Precision = 'exact' | 'grid6' | 'grid4' | 'off'
export type ConnState = 'connecting' | 'connected' | 'silent' | 'error'

/** A satellite above the horizon, as the server sends it. */
export interface Satellite {
  prn: number
  /** gpsd's `gnssid`: 0 GPS, 1 SBAS, 2 Galileo, 3 BeiDou, 5 QZSS, 6 GLONASS. */
  gnss?: number
  az: number
  el: number
  /** Signal to noise, dB-Hz. */
  snr?: number
  used: boolean
}

export interface GpsLocation {
  source: 'gps' | 'config'
  lat: number
  lon: number
  /** Signed-in users only, and only from a 3D fix or the config. */
  alt_m?: number
  locator?: string
}

export interface GpsConnection {
  state: ConnState
  /** For `error`: `unreachable`, `closed`, `silent`, `not_gpsd` or `refused`. */
  error?: string
  /** gpsd's release, e.g. `3.25`. */
  release?: string
  devices: number
  /** gpsd answers but serves no receiver. */
  no_receiver: boolean
  /** The device asked for in `[gps] device` isn't one gpsd serves. */
  device_missing: boolean
}

export interface GpsFix {
  mode: FixMode
  /** Absent for anonymous viewers unless `location_precision` is `exact`. */
  lat?: number
  lon?: number
  eph_m?: number
  used: number
  visible: number
  hdop?: number
  pdop?: number
  /** Good enough to be the station position (`[gps] min_fix`). */
  good: boolean
}

export interface Gps {
  enabled: boolean
  sky_card: boolean
  precision: Precision
  location?: GpsLocation
  /** While `[gps] enabled`. */
  connection?: GpsConnection
  fix?: GpsFix
  /** Host clock minus GPS time. */
  clock?: { offset_ms: number; warn: boolean }
  satellites?: Satellite[]
}

/** More than any receiver tracks; the server sends at most 64. */
export const MAX_SATELLITES = 64

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const str = (v: unknown, max = 64): string | undefined =>
  typeof v === 'string' ? v.replace(/\p{Cc}/gu, '').slice(0, max) : undefined
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback
const inRange = (v: number | undefined, lo: number, hi: number) => (v !== undefined && v >= lo && v <= hi ? v : undefined)

function location(v: unknown): GpsLocation | undefined {
  if (!isObj(v)) return undefined
  const lat = inRange(num(v.lat), -90, 90)
  const lon = inRange(num(v.lon), -180, 180)
  if (lat === undefined || lon === undefined) return undefined
  const out: GpsLocation = { source: v.source === 'gps' ? 'gps' : 'config', lat, lon }
  const alt = num(v.alt_m)
  if (alt !== undefined) out.alt_m = alt
  const loc = str(v.locator, 6)
  if (loc && /^[A-R]{2}[0-9]{2}([a-x]{2})?$/.test(loc)) out.locator = loc
  return out
}

function satellites(v: unknown): Satellite[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: Satellite[] = []
  for (const s of v.slice(0, MAX_SATELLITES)) {
    if (!Array.isArray(s)) continue
    const [prn, gnss, az, el, snr, used] = s as unknown[]
    const p = num(prn)
    const a = inRange(num(az), 0, 360)
    const e = inRange(num(el), 0, 90)
    if (p === undefined || a === undefined || e === undefined) continue
    const sat: Satellite = { prn: p, az: a, el: e, used: used === true }
    const g = num(gnss)
    if (g !== undefined) sat.gnss = g
    const n = inRange(num(snr), 0, 99)
    if (n !== undefined) sat.snr = n
    out.push(sat)
  }
  return out
}

/** The `gps` data, checked; `undefined` for anything that isn't it (`null`
 * comes from a hotspot without a config). Unknown values fall back to safe
 * ones instead of failing the whole event. */
export function decodeGps(v: unknown): Gps | undefined {
  if (!isObj(v)) return undefined
  const gps: Gps = {
    enabled: v.enabled === true,
    sky_card: v.sky_card === true,
    precision: pick(v.location_precision, ['exact', 'grid6', 'grid4', 'off'] as const, 'grid6'),
  }
  const loc = location(v.location)
  if (loc) gps.location = loc
  if (isObj(v.connection)) {
    const c = v.connection
    gps.connection = {
      state: pick(c.state, ['connecting', 'connected', 'silent', 'error'] as const, 'connecting'),
      devices: num(c.devices) ?? 0,
      no_receiver: c.no_receiver === true,
      device_missing: c.device_missing === true,
    }
    const error = str(c.error, 16)
    if (error) gps.connection.error = error
    const release = str(c.release, 16)
    if (release) gps.connection.release = release
  }
  if (isObj(v.fix)) {
    const f = v.fix
    const fix: GpsFix = {
      mode: pick(f.mode, ['none', '2d', '3d'] as const, 'none'),
      used: num(f.used) ?? 0,
      visible: num(f.visible) ?? 0,
      good: f.good === true,
    }
    const lat = inRange(num(f.lat), -90, 90)
    const lon = inRange(num(f.lon), -180, 180)
    if (lat !== undefined && lon !== undefined) Object.assign(fix, { lat, lon })
    for (const k of ['eph_m', 'hdop', 'pdop'] as const) {
      const n = num(f[k])
      if (n !== undefined && n >= 0) fix[k] = n
    }
    gps.fix = fix
  }
  if (isObj(v.clock)) {
    const ms = num(v.clock.offset_ms)
    if (ms !== undefined) gps.clock = { offset_ms: ms, warn: v.clock.warn === true }
  }
  const sats = satellites(v.satellites)
  if (sats) gps.satellites = sats
  return gps
}

// --- The store ----------------------------------------------------------------

/** The latest `gps` data from the stream (snapshot or event). */
export const gpsStore = createStore<Gps | undefined>(undefined)

/** Take the stream's `gps` data. Unreadable data is dropped, keeping the last. */
export function setGps(data: unknown): void {
  if (data === null) {
    gpsStore.set(undefined)
    return
  }
  const gps = decodeGps(data)
  if (gps) gpsStore.set(gps)
}

const whole = (g: Gps | undefined) => g
const skyCard = (g: Gps | undefined) => g?.enabled === true && g.sky_card

/** The GPS state. */
export const useGps = (): Gps | undefined => useStore(gpsStore, whole)

/** Whether the station offers the Satellites card (`[gps] sky_card`):
 * changes only when that does, so the dashboard re-renders for nothing else. */
export const useSkyCardOffered = (): boolean => useStore(gpsStore, skyCard)

// --- What System health and the card show --------------------------------------

/** `0.12 s`, `1.4 s`, `12 s`: an offset's size. */
export function offsetText(ms: number): string {
  const s = Math.abs(ms) / 1000
  return t('gps.seconds', { value: s < 10 ? fixed(s, s < 1 ? 2 : 1) : String(Math.round(s)) })
}

const ERRORS = {
  unreachable: () => [t('gps.error.unreachable'), t('gps.error.unreachable.detail')],
  closed: () => [t('gps.error.closed'), t('gps.error.closed.detail')],
  silent: () => [t('gps.error.silent'), t('gps.error.silent.detail')],
  not_gpsd: () => [t('gps.error.not_gpsd'), t('gps.error.not_gpsd.detail')],
  refused: () => [t('gps.error.refused'), t('gps.error.refused.detail')],
} as const satisfies Record<string, () => [string, string]>
const ERROR_CODES = Object.keys(ERRORS) as (keyof typeof ERRORS)[]

/** The gpsd connection row. */
export function connectionStatus(gps: Gps): Status {
  const c = gps.connection
  if (!c) return { tone: 'pending', text: t('gps.conn.connecting') }
  switch (c.state) {
    case 'connecting':
      return { tone: 'pending', text: t('gps.conn.connecting') }
    case 'silent':
      return { tone: 'warn', text: t('gps.conn.silent'), detail: t('gps.conn.silentDetail') }
    case 'error': {
      const [text, detail] = ERRORS[pick(c.error, ERROR_CODES, 'unreachable')]()
      return { tone: 'warn', text, detail }
    }
    case 'connected':
      if (c.no_receiver) return { tone: 'warn', text: t('gps.conn.noReceiver'), detail: t('gps.conn.noReceiverDetail') }
      if (c.device_missing) return { tone: 'warn', text: t('gps.conn.deviceMissing'), detail: t('gps.conn.deviceMissingDetail') }
      return {
        tone: 'ok',
        text: t('gps.conn.connected'),
        ...(c.release && { detail: t('gps.conn.release', { release: c.release }) }),
      }
  }
}

/** `3D fix`, `2D fix`, `No fix`. */
export const fixName = (mode: FixMode) =>
  mode === '3d' ? t('gps.fix.3d') : mode === '2d' ? t('gps.fix.2d') : t('gps.fix.none')

/** The fix row. */
export function fixStatus(gps: Gps): Status {
  const f = gps.fix
  const up = gps.connection?.state === 'connected' && !gps.connection.no_receiver
  if (!f || !up) return { tone: 'pending', text: t('gps.fix.none') }
  const detail = t('gps.fix.detail', {
    used: f.used,
    visible: f.visible,
    eph: f.eph_m === undefined ? 'none' : String(Math.round(f.eph_m)),
  })
  if (f.mode === 'none') return { tone: 'warn', text: t('gps.fix.none'), detail: t('gps.fix.noneDetail') }
  if (!f.good) return { tone: 'warn', text: fixName(f.mode), detail: t('gps.fix.notUsed', { detail }) }
  return { tone: 'ok', text: fixName(f.mode), detail }
}

/** The clock row: the host clock against GPS time (checked, never set). */
export function clockStatus(gps: Gps): Status {
  const c = gps.clock
  if (!c) return { tone: 'pending', text: t('gps.clock.unchecked'), detail: t('gps.clock.uncheckedDetail') }
  const offset = offsetText(c.offset_ms)
  const dir = c.offset_ms >= 0 ? 'ahead' : 'behind'
  if (c.warn) {
    return { tone: 'warn', text: t('gps.clock.off', { offset }), detail: t('gps.clock.offDetail', { offset, dir }) }
  }
  return { tone: 'ok', text: t('gps.clock.ok'), detail: t('gps.clock.okDetail', { offset, dir }) }
}

/** System health's GPS rows, while `[gps]` is on: label, status, test id. */
export function healthRows(gps: Gps | undefined): [string, Status, string][] {
  if (!gps?.enabled) return []
  return [
    [t('gps.health.connection'), connectionStatus(gps), 'gps-connection'],
    [t('gps.health.fix'), fixStatus(gps), 'gps-fix'],
    [t('gps.health.clock'), clockStatus(gps), 'gps-clock'],
  ]
}

/** The folded card's pill: `3D · 9/14 · ±4 m`. */
export function fixPill(gps: Gps): { tone: Status['tone']; text: string; values: string[]; state: string } {
  const f = gps.fix
  const status = fixStatus(gps)
  if (!f || f.mode === 'none') return { tone: status.tone, text: status.text, values: [], state: status.text }
  const values = [t('gps.pill.sats', { used: f.used, visible: f.visible })]
  if (f.eph_m !== undefined) values.push(t('gps.pill.eph', { m: Math.round(f.eph_m) }))
  return {
    tone: status.tone,
    text: f.mode === '3d' ? t('gps.pill.3d') : t('gps.pill.2d'),
    values,
    state: status.detail ? t('gps.pill.state', { fix: status.text, detail: status.detail }) : status.text,
  }
}

/** A coordinate pair for people: `38.6458° N, 90.2083° W`, four decimals
 * (about 10 m; finer than any non-exact precision gives anyway). */
export function positionText(lat: number, lon: number): string {
  return t('gps.position', {
    lat: fixed(Math.abs(lat), 4),
    ns: lat >= 0 ? 'n' : 's',
    lon: fixed(Math.abs(lon), 4),
    ew: lon >= 0 ? 'e' : 'w',
  })
}

// --- The sky plot -------------------------------------------------------------

/** A satellite's place in a polar plot of radius `r` centred on (0, 0):
 * north up, east right, the horizon at `r`, the zenith in the middle. */
export function plotPoint(az: number, el: number, r: number): { x: number; y: number } {
  const d = ((90 - Math.max(0, Math.min(90, el))) / 90) * r
  const a = (az * Math.PI) / 180
  // `+ 0` turns -0 into 0.
  return { x: Math.round(d * Math.sin(a) * 10) / 10 + 0, y: Math.round(-d * Math.cos(a) * 10) / 10 + 0 }
}

/** A dot's radius by signal: 2.5 (none or weak) to 5 (50 dB-Hz and up). */
export const dotRadius = (snr: number | undefined) =>
  snr === undefined ? 2.5 : Math.round((2.5 + (Math.max(0, Math.min(50, snr) - 10) / 40) * 2.5) * 10) / 10

const GNSS: Record<number, string> = { 0: 'GPS', 1: 'SBAS', 2: 'Galileo', 3: 'BeiDou', 4: 'IMES', 5: 'QZSS', 6: 'GLONASS', 7: 'NavIC' }

/** The satellite system's name (never translated: these are names). */
export const gnssName = (gnss: number | undefined) => (gnss === undefined ? '' : (GNSS[gnss] ?? ''))
