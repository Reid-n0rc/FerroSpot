// The map's pure parts (#176): distance and bearing on the globe, the
// compass point, the stations heard in the window, and the tiles' state.
import type { Call, Position, StationPosition } from '../feed.ts'

/** The Earth's mean radius (IUGG), in km. */
const EARTH_KM = 6371.0088
const rad = (deg: number) => (deg * Math.PI) / 180

/** Great-circle distance from `a` to `b` (haversine), in km. */
export function distanceKm(a: Position, b: Position): number {
  const dLat = rad(b.lat - a.lat)
  const dLon = rad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The initial great-circle bearing from `a` to `b`, in whole degrees from
 * north, 0 to 359. */
export function bearingDeg(a: Position, b: Position): number {
  const dLon = rad(b.lon - a.lon)
  const y = Math.sin(dLon) * Math.cos(rad(b.lat))
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon)
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) % 360
}

export const COMPASS = ['n', 'nne', 'ne', 'ene', 'e', 'ese', 'se', 'sse', 's', 'ssw', 'sw', 'wsw', 'w', 'wnw', 'nw', 'nnw'] as const
export type CompassPoint = (typeof COMPASS)[number]

/** The nearest of the 16 compass points to `deg`. */
export const compassPoint = (deg: number): CompassPoint => COMPASS[Math.round(deg / 22.5) % 16]!

/** One station: by DMR ID when it has one, else by callsign, as the
 * server's history keeps them (`stream/history.rs`). */
export const stationKey = (p: Pick<StationPosition, 'from' | 'from_id'>) =>
  p.from_id === undefined ? p.from : `#${p.from_id}`

/** When a call's position was last known: its end, or its start while it
 * is on air. Unix seconds; `undefined` for a start time that won't parse. */
function callTime(c: Call): number | undefined {
  const started = Date.parse(c.started)
  return Number.isNaN(started) ? undefined : Math.round(started / 1000 + (c.duration_s ?? 0))
}

/** Each station's latest position: the stream's history, updated by the
 * live calls that carried one since. Newest first. */
export function stationsFrom(history: readonly StationPosition[], calls: readonly Call[]): StationPosition[] {
  const byKey = new Map<string, StationPosition>()
  for (const p of history) if (!byKey.has(stationKey(p))) byKey.set(stationKey(p), p)
  for (const c of calls) {
    const t = callTime(c)
    if (!c.position || t === undefined) continue
    const key = stationKey(c)
    const known = byKey.get(key)
    if (known && known.t >= t) continue
    const p: StationPosition = { from: c.from, mode: c.mode, lat: c.position.lat, lon: c.position.lon, t }
    if (c.from_id !== undefined) p.from_id = c.from_id
    const name = c.name ?? known?.name
    if (name !== undefined) p.name = name
    byKey.set(key, p)
  }
  return [...byKey.values()].sort((a, b) => b.t - a.t)
}

/** The positions sent within the last `hours` before `nowMs`. */
export const inWindow = (stations: readonly StationPosition[], nowMs: number, hours: number) =>
  stations.filter((p) => nowMs / 1000 - p.t <= hours * 3600)

/** Text for Leaflet's attribution control, which takes HTML: the station's
 * `[web.map] attribution` is shown as written, never as markup. */
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

/** Whether the map's tiles come: `loading` until the first one loads or
 * fails, `ok` once any has loaded, `offline` when they fail with none
 * loaded (no internet, the tile server down or blocked). */
export type TileState = 'loading' | 'ok' | 'offline'

export function nextTileState(state: TileState, event: 'load' | 'error'): TileState {
  if (event === 'load') return 'ok'
  return state === 'ok' ? 'ok' : 'offline'
}
