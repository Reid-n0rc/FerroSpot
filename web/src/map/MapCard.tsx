// The dashboard's Map card (#176, decision 95): where the stations heard in
// the last `[web.map] window_h` hours said they were, and the station
// itself. The list under the map is the content for screen readers and the
// keyboard: every pin has an entry, which opens the same details. Without
// tiles (no internet) the card says so and the list still shows.
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { feedSlice, useFeedSlice } from '../connection.ts'
import { callsOf, type MapSettings, type Position, type StationPosition } from '../feed.ts'
import { age } from '../format.ts'
import { positionText, useGps } from '../gps/gps.ts'
import HelpDetails from '../HelpDetails.tsx'
import Icon from '../icons.tsx'
import { t } from '../i18n/index.ts'
import Link from '../Link.tsx'
import { distance, useDisplayPrefs } from '../prefs/display.ts'
import Callsign from '../tiles/Callsign.tsx'
import ModeTag from '../tiles/ModeTag.tsx'
import Tile from '../tiles/Tile.tsx'
import TileBoundary from '../tiles/TileBoundary.tsx'
import { useMinute, useNow } from '../ticker.ts'
import { bearingDeg, compassPoint, distanceKm, inWindow, nextTileState, stationKey, stationsFrom, type TileState } from './geo.ts'
import MapView from './MapView.tsx'
import { useHistoryPositions, useMapSettings } from './shown.ts'

const CALLS = feedSlice('last_heard')

const isoOf = (t: number) => new Date(t * 1000).toISOString()

/** `12 km NE (45°)` from the station, or nothing without its location. */
function useFrom(home: Position | undefined) {
  const [{ units }] = useDisplayPrefs()
  return (p: Position) => {
    if (!home) return undefined
    const deg = bearingDeg(home, p)
    return t('map.distanceBearing', {
      distance: distance(distanceKm(home, p), units),
      point: t(`map.compass.${compassPoint(deg)}`),
      degrees: deg,
    })
  }
}

/** A station's details: the popup a pin or a list entry opens. */
function Details({ station, from, onClose, focus }: { station: StationPosition; from?: string; onClose: () => void; focus: boolean }) {
  const now = useNow()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) heading.current?.focus()
  }, [focus, station])
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose()
  }
  return (
    <div className="map-details" onKeyDown={onKeyDown} data-testid="map-details">
      <div className="map-details-head">
        <h3 tabIndex={-1} ref={heading}>
          <bdi className="callsign" translate="no">
            {station.from}
          </bdi>
        </h3>
        <button type="button" className="icon-button" aria-label={t('map.close')} title={t('map.close')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <dl className="map-facts">
        {station.name && (
          <div>
            <dt>{t('map.name')}</dt>
            <dd>
              <bdi>{station.name}</bdi>
            </dd>
          </div>
        )}
        <div>
          <dt>{t('map.lastHeard')}</dt>
          <dd>{age(isoOf(station.t), now)}</dd>
        </div>
        <div>
          <dt>{t('map.mode')}</dt>
          <dd>
            <ModeTag mode={station.mode} />
          </dd>
        </div>
        {from && (
          <div>
            <dt>{t('map.fromStation')}</dt>
            <dd>{from}</dd>
          </div>
        )}
      </dl>
      <Link to={`/activity?call=${encodeURIComponent(station.from)}`}>{t('map.showCalls')}</Link>
    </div>
  )
}

export interface MapBodyProps {
  settings: MapSettings
  stations: readonly StationPosition[]
  home?: Position
  /** For the station's own entry: what this viewer may see of it. */
  homeText?: string
}

/** The map, the offline note and the station list: the card's body, and
 * later the `/map` page's. */
export function MapBody({ settings, stations, home, homeText }: MapBodyProps) {
  const now = useNow()
  const from = useFrom(home)
  const [selected, setSelected] = useState<string>()
  const [tiles, setTiles] = useState<TileState>(() => (navigator.onLine === false ? 'offline' : 'loading'))
  // Opened from the list: focus goes into the details and back on close.
  const [fromList, setFromList] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const open = stations.find((s) => stationKey(s) === selected)
  const close = () => {
    const key = selected
    setSelected(undefined)
    if (fromList && key !== undefined) list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
    setFromList(false)
  }
  const showMap = home !== undefined || stations.length > 0
  return (
    <div className="map-body">
      {tiles === 'offline' && showMap && (
        <p className="map-offline" role="status" data-testid="map-offline">
          {t('map.offline')}
        </p>
      )}
      {showMap && (
        <MapView
          settings={settings}
          stations={stations}
          home={home}
          selected={selected}
          onSelect={(key) => {
            setSelected(key)
            if (key === undefined) setFromList(false)
          }}
          onTile={(event) => setTiles((s) => nextTileState(s, event))}
          details={open && <Details station={open} from={from(open)} onClose={close} focus={fromList} />}
        />
      )}
      <ul className="map-list" ref={list} aria-label={t('map.listLabel')} data-testid="map-list">
        {home && (
          <li className="map-entry map-entry-home">
            <span className="map-key map-key-home" aria-hidden="true" />
            <span className="map-entry-text">
              <span className="map-entry-name">{t('map.home')}</span>
              <span className="detail">
                <bdi>{homeText}</bdi>
              </span>
            </span>
          </li>
        )}
        {stations.map((s) => {
          const key = stationKey(s)
          const away = from(s)
          return (
            <li key={key} className="map-entry">
              <span className="map-key" aria-hidden="true" />
              <button
                type="button"
                className="map-entry-text"
                data-key={key}
                aria-expanded={selected === key}
                onClick={() => {
                  setFromList(true)
                  setSelected(key)
                }}
              >
                <span className="map-entry-name">
                  <Callsign callsign={s.from} name={s.name} />
                </span>
                <span className="detail">
                  {away ? t('map.entry', { from: away, age: age(isoOf(s.t), now) }) : age(isoOf(s.t), now)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {stations.length === 0 && (
        <p className="empty" data-testid="map-empty">
          {t('map.empty', { hours: settings.window_h })}
        </p>
      )}
      <HelpDetails testId="map-help">
        <p>{t('map.privacy')}</p>
      </HelpDetails>
    </div>
  )
}

/** The card with its data: the stations heard in the window and, when the
 * hotspot shares it with this viewer, its own location. */
function LiveMap() {
  const settings = useMapSettings()
  const history = useHistoryPositions()
  const calls = callsOf(useFeedSlice(CALLS).snapshot)
  const minute = useMinute()
  const hours = settings?.window_h ?? 24
  const stations = useMemo(() => inWindow(stationsFrom(history, calls), minute * 60_000, hours), [history, calls, minute, hours])
  const location = useGps()?.location
  const home = useMemo(() => (location ? { lat: location.lat, lon: location.lon } : undefined), [location])
  if (!settings?.enabled) return null
  const homeText = location && (location.locator ?? positionText(location.lat, location.lon))
  return (
    <div className="card-slot slot-map" data-card="map">
      <TileBoundary title={t('map.card.title')}>
        <Tile id="map" title={t('map.card.title')} testId="map-card">
          <MapBody settings={settings} stations={stations} home={home} homeText={homeText} />
        </Tile>
      </TileBoundary>
    </div>
  )
}

export default memo(LiveMap)
