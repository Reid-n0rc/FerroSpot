// The Leaflet map (#176, decision 95), in the lazy map chunk with its CSS,
// served from the image. Tiles come straight from `[web.map] tile_url`
// (no proxy), within view only, with the attribution as text. For screen
// readers the map is decorative: the tiles and pins are hidden and the
// station list beside it is the content; the zoom buttons and a station's
// details (a popup the list or a pin opens) stay reachable.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  control,
  divIcon,
  latLngBounds,
  layerGroup,
  map as leafletMap,
  marker,
  popup,
  tileLayer,
  type LayerGroup,
  type Map as LeafletMap,
  type Popup,
} from 'leaflet/dist/leaflet-src.esm.js'
import 'leaflet/dist/leaflet.css'
import type { MapSettings, Position, StationPosition } from '../feed.ts'
import { t } from '../i18n/index.ts'
import { escapeHtml, stationKey } from './geo.ts'
import './map.css'

/** OpenStreetMap's tiles go to 19; one less keeps a hotspot's viewers off
 * the most expensive zoom (its tile usage policy asks for light use). */
export const MAX_ZOOM = 18
/** No closer than this when fitting the pins, so one pin isn't a street. */
const FIT_MAX_ZOOM = 11

export interface MapViewProps {
  settings: MapSettings
  stations: readonly StationPosition[]
  home?: Position
  /** The station whose details show, by `stationKey`. */
  selected?: string
  onSelect(key: string | undefined): void
  onTile(event: 'load' | 'error'): void
  /** What the open station's popup shows. */
  details?: ReactNode
}

const pin = (home: boolean) =>
  divIcon({ className: home ? 'map-pin map-pin-home' : 'map-pin', html: '', iconSize: [18, 18], iconAnchor: [9, 9] })

export default function MapView({ settings, stations, home, selected, onSelect, onTile, details }: MapViewProps) {
  const el = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<{ map: LeafletMap; pins: LayerGroup; popup: Popup; body: HTMLElement }>()
  // The latest callbacks, for Leaflet's handlers made once.
  const on = useRef({ onSelect, onTile })
  useEffect(() => {
    on.current = { onSelect, onTile }
  })
  const fitted = useRef(false)

  useEffect(() => {
    const map = leafletMap(el.current!, { zoomControl: false, keyboard: false, maxZoom: MAX_ZOOM, worldCopyJump: true })
    control
      .zoom({ zoomInTitle: t('map.zoomIn'), zoomOutTitle: t('map.zoomOut') })
      .addTo(map)
    map.attributionControl.setPrefix(false)
    // The browser's normal Referer for the tile server (its usage policy
    // asks for one), though the app's pages send none (`no-referrer`): the
    // origin only, never the path.
    tileLayer(settings.tile_url, {
      attribution: escapeHtml(settings.attribution),
      maxZoom: MAX_ZOOM,
      referrerPolicy: 'strict-origin',
      updateWhenIdle: true,
      keepBuffer: 1,
    })
      .on('tileload', () => on.current.onTile('load'))
      .on('tileerror', () => on.current.onTile('error'))
      .addTo(map)
    for (const pane of ['tilePane', 'shadowPane', 'overlayPane', 'markerPane']) {
      map.getPane(pane)?.setAttribute('aria-hidden', 'true')
    }
    const body = document.createElement('div')
    const pop = popup({ closeButton: false, autoPanPadding: [8, 8], maxWidth: 260 }).setContent(body)
    map.on('popupclose', () => on.current.onSelect(undefined))
    const pins = layerGroup().addTo(map)
    setState({ map, pins, popup: pop, body })
    return () => {
      map.off()
      map.remove()
    }
  }, [settings.tile_url, settings.attribution])

  // The pins, and the first view that shows them all.
  useEffect(() => {
    if (!state) return
    state.pins.clearLayers()
    const all: [number, number][] = []
    const add = (p: Position, isHome: boolean, key?: string) => {
      all.push([p.lat, p.lon])
      const m = marker([p.lat, p.lon], { icon: pin(isHome), keyboard: false, zIndexOffset: isHome ? 0 : 100 })
      if (key !== undefined) m.on('click', () => on.current.onSelect(key))
      m.addTo(state.pins)
    }
    if (home) add(home, true)
    for (const s of stations) add(s, false, stationKey(s))
    if (fitted.current || all.length === 0) return
    fitted.current = true
    if (all.length === 1) state.map.setView(all[0]!, FIT_MAX_ZOOM - 2)
    else state.map.fitBounds(latLngBounds(all), { padding: [24, 24], maxZoom: FIT_MAX_ZOOM })
  }, [state, stations, home])

  // The open station's popup, open before the details' own effects run
  // (they focus their heading).
  const open = selected === undefined ? undefined : stations.find((s) => stationKey(s) === selected)
  useLayoutEffect(() => {
    if (!state) return
    if (open) state.popup.setLatLng([open.lat, open.lon]).openOn(state.map)
    else state.map.closePopup(state.popup)
  }, [state, open])

  return (
    <>
      <div ref={el} className="map-view" data-testid="map-view" data-open={open ? '' : undefined} />
      {state && open && createPortal(details, state.body)}
    </>
  )
}
