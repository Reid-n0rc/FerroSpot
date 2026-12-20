// The demo's GPS (#284): a simulated gpsd at a made-up place (the Gateway
// Arch, St. Louis; no one's station), with a 3D fix and a sky of satellites
// that drift slowly, so the Satellites card and System health's GPS rows
// render. Sent as the server would: in the snapshot and as `gps` events at
// most every 5 s, without the exact position for a viewer.

/** At most one `gps` event per this, as the server (`PUBLISH_INTERVAL`). */
export const GPS_EVERY_MS = 5000

const LAT = 38.62645
const LON = -90.184776
const LOCATOR = 'EM48vp'

/** [PRN, gnssid, azimuth at t=0, elevation, SNR, used]. */
const SKY: readonly [number, number, number, number, number, boolean][] = [
  [2, 0, 41, 64, 44, true],
  [5, 0, 187, 31, 38, true],
  [12, 0, 297, 52, 41, true],
  [15, 0, 112, 18, 29, true],
  [18, 0, 255, 9, 0, false],
  [24, 0, 340, 27, 35, true],
  [25, 0, 74, 44, 40, true],
  [29, 0, 215, 70, 46, true],
  [7, 2, 150, 58, 42, true],
  [19, 2, 10, 12, 24, false],
  [26, 2, 268, 36, 37, true],
  [70, 6, 128, 21, 30, false],
  [79, 6, 318, 61, 39, true],
  [134, 1, 210, 34, 33, false],
]

/** The `gps` data at `now`; `viewer` gets the grid square only (the
 * server's default `location_precision`). */
export function demoGps(now: number, viewer: boolean): unknown {
  // Satellites turn about a degree a minute in azimuth.
  const drift = Math.floor(now / 60_000) % 360
  const satellites = SKY.map(([prn, gnss, az, el, snr, used]) => [
    prn,
    gnss,
    (az + drift) % 360,
    el,
    snr === 0 ? null : snr,
    used,
  ])
  const used = SKY.filter((s) => s[5]).length
  // A small wander of the clock check, always well inside a second.
  const offset = 20 + (Math.floor(now / GPS_EVERY_MS) % 5) * 10
  const gps = {
    enabled: true,
    sky_card: true,
    location_precision: 'grid6',
    location: { source: 'gps', lat: LAT, lon: LON, alt_m: 142, locator: LOCATOR },
    connection: {
      state: 'connected',
      release: '3.25',
      devices: 1,
      no_receiver: false,
      device: '/dev/ttyACM0',
      device_missing: false,
    },
    fix: { mode: '3d', lat: LAT, lon: LON, alt_m: 142, eph_m: 4, used, visible: SKY.length, hdop: 0.9, pdop: 1.6, good: true },
    clock: { offset_ms: offset, warn: false },
    satellites,
  }
  if (!viewer) return gps
  // As `gps::redact` does for `grid6`: the square's centre, no height, no device.
  const { device: _device, ...connection } = gps.connection
  const { lat: _lat, lon: _lon, alt_m: _alt, ...fix } = gps.fix
  return {
    ...gps,
    connection,
    fix,
    location: { source: 'gps', lat: 38.645833, lon: -90.208333, locator: LOCATOR },
  }
}

export const demoGpsSettings = {
  enabled: true,
  host: 'gpsd.local',
  port: 2947,
  device: '',
  use_location: true,
  min_fix: '3d',
  location_precision: 'grid6',
  sky_card: true,
}

export const demoGpsProbe = {
  ok: true,
  release: '3.25',
  devices: ['/dev/ttyACM0'],
  fix: '3d',
}
