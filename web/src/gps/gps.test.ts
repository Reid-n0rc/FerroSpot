import { afterEach, describe, expect, it } from 'vitest'
import {
  clockStatus,
  connectionStatus,
  decodeGps,
  dotRadius,
  fixPill,
  fixStatus,
  gnssName,
  gpsStore,
  healthRows,
  MAX_SATELLITES,
  offsetText,
  plotPoint,
  positionText,
  setGps,
  type Gps,
} from './gps.ts'
import { WIRE } from './fixture.ts'

const decoded = (patch: Record<string, unknown> = {}) => decodeGps({ ...WIRE, ...patch })!
const conn = (patch: Record<string, unknown>) => decoded({ connection: { ...WIRE.connection, ...patch } })

afterEach(() => gpsStore.set(undefined))

describe('decodeGps', () => {
  it('reads the server view', () => {
    const g = decoded()
    expect(g).toMatchObject({ enabled: true, sky_card: true, precision: 'grid6' })
    expect(g.location).toEqual({ source: 'gps', lat: 44.06901, lon: -121.314246, alt_m: 1123, locator: 'CN94ib' })
    expect(g.connection).toEqual({ state: 'connected', release: '3.27.5', devices: 1, no_receiver: false, device_missing: false })
    expect(g.fix).toEqual({ mode: '3d', lat: 44.06901, lon: -121.314246, eph_m: 4, used: 9, visible: 14, hdop: 0.9, pdop: 1.6, good: true })
    expect(g.clock).toEqual({ offset_ms: 120, warn: false })
    expect(g.satellites).toEqual([
      { prn: 2, gnss: 0, az: 41, el: 64, snr: 44, used: true },
      { prn: 18, gnss: 0, az: 255, el: 9, used: false },
    ])
  })

  it('takes a viewer view and the bare minimum', () => {
    const g = decodeGps({ enabled: false, location: { source: 'config', lat: 38.6, lon: -90.2 } })!
    expect(g).toEqual({ enabled: false, sky_card: false, precision: 'grid6', location: { source: 'config', lat: 38.6, lon: -90.2 } })
    expect(decodeGps({ enabled: true, location: null, connection: { state: 'error', error: 'unreachable' } })!.connection).toEqual({
      state: 'error',
      error: 'unreachable',
      devices: 0,
      no_receiver: false,
      device_missing: false,
    })
  })

  it('drops what is out of range or not what it says', () => {
    expect(decodeGps(null)).toBeUndefined()
    expect(decodeGps([])).toBeUndefined()
    const g = decodeGps({
      enabled: 'yes',
      location_precision: 'metre',
      location: { lat: 91, lon: 0 },
      connection: { state: 'weird', error: 'x'.repeat(40), release: 3 },
      fix: { mode: '4d', lat: 10, lon: 200, eph_m: -1, hdop: 'a', used: 'x' },
      clock: { offset_ms: 'soon' },
      satellites: [[1, 0, 400, 10, 30, true], 'x', [2, null, 10, -5, 30, true], [3, 'gps', 10, 20, 120, 1]],
    })!
    expect(g.enabled).toBe(false)
    expect(g.precision).toBe('grid6')
    expect(g.location).toBeUndefined()
    expect(g.connection).toEqual({ state: 'connecting', error: 'x'.repeat(16), devices: 0, no_receiver: false, device_missing: false })
    expect(g.fix).toEqual({ mode: 'none', used: 0, visible: 0, good: false })
    expect(g.clock).toBeUndefined()
    expect(g.satellites).toEqual([{ prn: 3, az: 10, el: 20, used: false }])
    expect(decodeGps({ location: { lat: 1, lon: 2, locator: 'zz99' } })!.location).toEqual({ source: 'config', lat: 1, lon: 2 })
  })

  it('keeps at most 64 satellites', () => {
    const many = Array.from({ length: 80 }, (_, i) => [i, 0, i, 45, 30, false])
    expect(decodeGps({ satellites: many })!.satellites).toHaveLength(MAX_SATELLITES)
  })
})

describe('the store', () => {
  it('takes good data, clears on null and keeps the last on bad data', () => {
    setGps(WIRE)
    expect(gpsStore.get()?.fix?.mode).toBe('3d')
    setGps('nonsense')
    expect(gpsStore.get()?.fix?.mode).toBe('3d')
    setGps(null)
    expect(gpsStore.get()).toBeUndefined()
  })
})

describe('System health rows', () => {
  it('are none while GPS is off', () => {
    expect(healthRows(undefined)).toEqual([])
    expect(healthRows(decoded({ enabled: false }))).toEqual([])
  })

  it('show the connection, fix and clock', () => {
    const rows = healthRows(decoded())
    expect(rows.map(([label, s, id]) => [label, s.tone, s.text, id])).toEqual([
      ['GPS', 'ok', 'Connected', 'gps-connection'],
      ['GPS fix', 'ok', '3D fix', 'gps-fix'],
      ['Clock', 'ok', 'In step', 'gps-clock'],
    ])
    expect(rows[0]![1].detail).toBe('gpsd 3.27.5')
    expect(rows[1]![1].detail).toBe('9 satellites used of 14 visible, ±4 m')
    expect(rows[2]![1].detail).toBe('0.12 s ahead of GPS time')
  })

  it('says "no GPS receiver" when gpsd has none, as a warning and not an error', () => {
    const s = connectionStatus(conn({ devices: 0, no_receiver: true, device: null }))
    expect(s).toMatchObject({ tone: 'warn', text: 'No GPS receiver' })
    expect(s.detail).toMatch(/no GPS receiver is attached/)
    expect(fixStatus(conn({ no_receiver: true }))).toEqual({ tone: 'pending', text: 'No fix' })
  })

  it('names each connection problem', () => {
    expect(connectionStatus(decoded({ connection: undefined }))).toMatchObject({ tone: 'pending', text: 'Connecting' })
    expect(connectionStatus(conn({ state: 'connecting' })).text).toBe('Connecting')
    expect(connectionStatus(conn({ state: 'silent' })).text).toBe('No data')
    expect(connectionStatus(conn({ device_missing: true })).text).toBe('Device not found')
    expect(connectionStatus(conn({ release: undefined })).detail).toBeUndefined()
    const texts = ['unreachable', 'closed', 'silent', 'not_gpsd', 'refused', 'other'].map((error) => {
      const s = connectionStatus(conn({ state: 'error', error }))
      expect(s.tone).toBe('warn')
      expect(s.detail).toBeTruthy()
      return s.text
    })
    expect(texts).toEqual([
      "Can't reach gpsd",
      'gpsd closed the connection',
      'gpsd stopped sending',
      'Not a gpsd server',
      'gpsd refused the request',
      "Can't reach gpsd",
    ])
  })

  it('says when the fix is missing or too weak', () => {
    expect(fixStatus(decoded({ fix: undefined })).tone).toBe('pending')
    expect(fixStatus(decoded({ fix: { ...WIRE.fix, mode: 'none' } }))).toMatchObject({ tone: 'warn', text: 'No fix' })
    const weak = fixStatus(decoded({ fix: { ...WIRE.fix, mode: '2d', good: false, eph_m: null } }))
    expect(weak).toMatchObject({ tone: 'warn', text: '2D fix' })
    expect(weak.detail).toBe('9 satellites used of 14 visible. Not yet good enough for the station position (Settings → GPS, minimum fix).')
  })

  it('warns when the clock is more than a second off', () => {
    expect(clockStatus(decoded({ clock: undefined }))).toMatchObject({ tone: 'pending', text: 'Not checked' })
    const off = clockStatus(decoded({ clock: { offset_ms: -2400, warn: true } }))
    expect(off).toMatchObject({ tone: 'warn', text: 'Off by 2.4 s' })
    expect(off.detail).toMatch(/^The hotspot's clock is 2.4 s behind GPS time. FerroSpot only checks it/)
    expect(offsetText(42_000)).toBe('42 s')
  })
})

describe('the folded pill', () => {
  it('reads 3D · 9/14 · ±4 m', () => {
    expect(fixPill(decoded())).toEqual({
      tone: 'ok',
      text: '3D',
      values: ['9/14', '±4 m'],
      state: '3D fix: 9 satellites used of 14 visible, ±4 m',
    })
  })

  it('without a fix or an error estimate', () => {
    expect(fixPill(decoded({ fix: { ...WIRE.fix, mode: 'none' } }))).toEqual({ tone: 'warn', text: 'No fix', values: [], state: 'No fix' })
    const twoD = fixPill(decoded({ fix: { ...WIRE.fix, mode: '2d', eph_m: undefined } }))
    expect([twoD.text, twoD.values]).toEqual(['2D', ['9/14']])
    const g: Gps = { ...decoded(), connection: undefined }
    expect(fixPill(g).state).toBe('No fix')
  })
})

describe('the sky plot', () => {
  it('puts north up, east right and the zenith in the middle', () => {
    expect(plotPoint(0, 0, 60)).toEqual({ x: 0, y: -60 })
    expect(plotPoint(90, 0, 60)).toEqual({ x: 60, y: 0 })
    expect(plotPoint(180, 45, 60)).toEqual({ x: 0, y: 30 })
    expect(plotPoint(123, 90, 60)).toEqual({ x: 0, y: 0 })
    expect(plotPoint(270, -10, 60)).toEqual({ x: -60, y: 0 })
  })

  it('sizes dots by signal', () => {
    expect([undefined, 0, 10, 30, 50, 60].map(dotRadius)).toEqual([2.5, 2.5, 2.5, 3.8, 5, 5])
  })

  it('names the systems', () => {
    expect([0, 2, 6, 99, undefined].map(gnssName)).toEqual(['GPS', 'Galileo', 'GLONASS', '', ''])
  })
})

it('writes positions with hemispheres', () => {
  expect(positionText(38.6458333, -90.2083333)).toBe('38.6458° N, 90.2083° W')
  expect(positionText(-33.86, 151.21)).toBe('33.8600° S, 151.2100° E')
})
