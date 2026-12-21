// What the map (#176, decision 95) needs from the main bundle: its settings
// from the station facts (`[web.map]`), and each station's latest position
// from the stream's `snapshot` (`history.positions`). Kept small: Leaflet and
// everything that draws the map are in the lazy map chunk.
import { feedSlice, useFeedSlice } from '../connection.ts'
import { callsOf, type MapSettings, type StationPosition } from '../feed.ts'
import { gpsStore } from '../gps/gps.ts'
import { createStore, useStore } from '../store.ts'

const STATION = feedSlice('station')
const CALLS = feedSlice('last_heard')

/** `[web.map]`, or `undefined` before the first snapshot (or from an older
 * hotspot that doesn't send it). */
export function useMapSettings(): MapSettings | undefined {
  return useFeedSlice(STATION).snapshot?.station?.map
}

/** The positions the last `snapshot` event carried, newest first. */
export const positionsStore = createStore<readonly StationPosition[]>([])

const hasHome = (g: ReturnType<typeof gpsStore.get>) => g?.location !== undefined
const hasAny = (p: readonly StationPosition[]) => p.length > 0

/** Whether the dashboard shows the Map card: the hotspot shows the map
 * (`[web.map] enabled`) and there is something to put on it, the station's
 * own location or a position a station sent. Otherwise its chunk (Leaflet)
 * isn't loaded at all. */
export function useMapShown(): boolean {
  const enabled = useMapSettings()?.enabled === true
  const home = useStore(gpsStore, hasHome)
  const heard = useStore(positionsStore, hasAny)
  const live = callsOf(useFeedSlice(CALLS).snapshot).some((c) => c.position !== undefined)
  return enabled && (home || heard || live)
}

export const setPositions = (positions: readonly StationPosition[]): void => positionsStore.set(positions)

const whole = <T,>(v: T) => v

export const useHistoryPositions = (): readonly StationPosition[] => useStore(positionsStore, whole)
