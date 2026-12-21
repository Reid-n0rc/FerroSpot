// The Map card (#176) with the real Leaflet: jsdom has no layout, so the
// map has no size and loads no tile images; the tests fire the tiles'
// events themselves.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MapSettings, StationPosition } from '../feed.ts'
import { FakeEventSource, makeCall } from '../activity/test-feed.ts'
import station from '../fixtures/station-snapshot.json'
import { WIRE } from '../gps/fixture.ts'
import { gpsStore } from '../gps/gps.ts'
import MapSlot from './MapSlot.tsx'
import { displayPref, DISPLAY_DEFAULTS } from '../prefs/display.ts'
import LiveMap, { MapBody } from './MapCard.tsx'
import { MAX_ZOOM } from './MapView.tsx'
import { positionsStore } from './shown.ts'

const SETTINGS: MapSettings = {
  enabled: true,
  tile_url: 'https://tile.example.org/{z}/{x}/{y}.png',
  attribution: '<b>Tiles</b> © Example',
  window_h: 24,
}
const NOW = Date.UTC(2026, 11, 21, 12, 0, 0)
const HOME = { lat: 38.627, lon: -90.1994 }
const STATIONS: StationPosition[] = [
  { from: 'N1CALL', from_id: 3100001, name: 'Ann', mode: 'DMR', lat: 41.8781, lon: -87.6298, t: NOW / 1000 - 180 },
  { from: 'N2CALL', mode: 'YSF', lat: 38.7, lon: -90.3, t: NOW / 1000 - 7200 },
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  act(() => {
    gpsStore.set(undefined)
    positionsStore.set([])
  })
  displayPref.set({ ...DISPLAY_DEFAULTS })
  window.localStorage.clear()
})

/** The tile `<img>`s Leaflet made, after a resize gives the map a size. */
function fireTile(container: HTMLElement, event: 'load' | 'error') {
  const img = container.querySelector<HTMLImageElement>('.leaflet-tile')
  if (!img) throw new Error('no tile image')
  act(() => {
    img.dispatchEvent(new Event(event))
  })
}

describe('MapBody', () => {
  beforeEach(() => {
    // A size, so Leaflet asks for tiles.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200)
  })

  it('pins the stations and the hotspot, with a list entry each and the tiles as configured', () => {
    const { container } = render(<MapBody settings={SETTINGS} stations={STATIONS} home={HOME} homeText="EM48sp" />)
    // Pins: a diamond for the hotspot, dots for the stations.
    expect(container.querySelectorAll('.map-pin')).toHaveLength(3)
    expect(container.querySelectorAll('.map-pin-home')).toHaveLength(1)
    // The list is the content: names, distance and bearing, age.
    const list = screen.getByRole('list', { name: 'Stations on the map' })
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'This hotspotEM48sp',
      'N1CALL Ann422 km NNE (30°) · 3 min ago',
      'N2CALL12 km NW (313°) · 2 h ago',
    ])
    // Tiles from the configured server, with the origin as Referer and the
    // credit as text.
    const tile = container.querySelector<HTMLImageElement>('.leaflet-tile')!
    expect(tile.src).toMatch(/^https:\/\/tile\.example\.org\/\d+\/\d+\/\d+\.png$/)
    expect(tile.referrerPolicy).toBe('strict-origin')
    expect(container.querySelector('.leaflet-control-attribution')!.textContent).toBe('<b>Tiles</b> © Example')
    // Decorative for screen readers; the zoom buttons keep their names.
    expect(container.querySelector('.leaflet-tile-pane')).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('.leaflet-marker-pane')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeInTheDocument()
    expect(MAX_ZOOM).toBe(18)
  })

  it('says so when no tile loads, and not once one has', () => {
    const { container } = render(<MapBody settings={SETTINGS} stations={STATIONS} home={HOME} />)
    expect(screen.queryByTestId('map-offline')).not.toBeInTheDocument()
    fireTile(container, 'error')
    expect(screen.getByTestId('map-offline')).toHaveTextContent("Map tiles can't be loaded; positions are listed below.")
    // The list is still there.
    expect(screen.getAllByRole('button', { name: /N1CALL/ })).toHaveLength(1)
    fireTile(container, 'load')
    expect(screen.queryByTestId('map-offline')).not.toBeInTheDocument()
  })

  it('opens the details from the list, focuses them and gives focus back on close', () => {
    const { container } = render(<MapBody settings={SETTINGS} stations={STATIONS} home={HOME} />)
    const entry = screen.getByRole('button', { name: /N1CALL/ })
    fireEvent.click(entry)
    expect(entry).toHaveAttribute('aria-expanded', 'true')
    const details = screen.getByTestId('map-details')
    expect(container.querySelector('.leaflet-popup-pane')).toContainElement(details)
    // The zoom buttons and the credit step aside while it is open.
    expect(screen.getByTestId('map-view')).toHaveAttribute('data-open')
    expect(within(details).getByRole('heading', { name: 'N1CALL' })).toHaveFocus()
    expect(details).toHaveTextContent('NameAnn')
    expect(details).toHaveTextContent('Last heard3 min ago')
    expect(details).toHaveTextContent('ModeDMR')
    expect(details).toHaveTextContent('From here422 km NNE (30°)')
    expect(within(details).getByRole('link', { name: 'Show calls' })).toHaveAttribute('href', '/activity?call=N1CALL')
    fireEvent.keyDown(details, { key: 'Escape' })
    expect(screen.queryByTestId('map-details')).not.toBeInTheDocument()
    expect(entry).toHaveFocus()
    expect(entry).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTestId('map-view')).not.toHaveAttribute('data-open')
    // The close button does the same.
    fireEvent.click(entry)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('map-details')).not.toBeInTheDocument()
    expect(entry).toHaveFocus()
  })

  it('opens the details from a pin, without moving focus', () => {
    const { container } = render(<MapBody settings={SETTINGS} stations={STATIONS} />)
    const pins = container.querySelectorAll('.map-pin')
    // Newest first: the last pin added is N2CALL.
    fireEvent.click(pins[1]!)
    const details = screen.getByTestId('map-details')
    expect(details).toHaveTextContent('N2CALL')
    expect(details).not.toHaveTextContent('Name')
    // Without the hotspot's location: no distance.
    expect(details).not.toHaveTextContent('From here')
    expect(document.body).toHaveFocus()
    fireEvent.click(within(details).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('map-details')).not.toBeInTheDocument()
    // No hotspot location: the list says how long ago only.
    expect(screen.getByRole('button', { name: /N2CALL/ })).toHaveTextContent('N2CALL2 h ago')
  })

  it('shows no map with nothing to pin, and says what will show', () => {
    const { container } = render(<MapBody settings={{ ...SETTINGS, window_h: 1 }} stations={[]} />)
    expect(container.querySelector('.leaflet-container')).toBeNull()
    expect(screen.getByTestId('map-empty')).toHaveTextContent(
      'No station has sent a position in the last hour. Stations whose radios send GPS show here.',
    )
    expect(screen.getByTestId('map-help')).toHaveTextContent('Positions are what stations send over the air')
  })

  it('starts offline when the browser is', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(<MapBody settings={SETTINGS} stations={[]} home={HOME} />)
    expect(screen.getByTestId('map-offline')).toBeInTheDocument()
  })
})

describe('the live card', () => {
  beforeEach(() => vi.stubGlobal('EventSource', FakeEventSource))
  afterEach(() => {
    vi.unstubAllGlobals()
    FakeEventSource.last = undefined
  })

  /** A snapshot with `[web.map]`, the history's positions and these calls. */
  function send(map: Partial<MapSettings>, positions: unknown[], calls = [makeCall(60)], gps: unknown = null) {
    const status = { ...station, station: { ...station.station, map: { ...station.station.map, ...map } }, last_heard: calls }
    FakeEventSource.last!.emit('snapshot', { status, history: { calls: [], positions }, gps })
  }

  it('shows the stations in the window and a live call that sent a position', async () => {
    render(<MapSlot />)
    send({}, [
      { from: 'N1CALL', mode: 'DMR', lat: 41.8781, lon: -87.6298, t: NOW / 1000 - 600 },
      // Older than the window: left out.
      { from: 'N9CALL', mode: 'DMR', lat: 40, lon: -88, t: NOW / 1000 - 25 * 3600 },
    ], [makeCall(30, { from: 'N3CALL', from_id: 3100003, position: { lat: 38.7, lon: -90.3 } }, NOW)], WIRE)
    const card = await screen.findByRole('region', { name: 'Map' })
    const list = within(card).getByRole('list', { name: 'Stations on the map' })
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('This hotspotCN94ib')
    expect(items[1]).toHaveTextContent(/^N3CALL2639 km E \(\d+°\) · 26 s ago$/)
    expect(items[2]).toHaveTextContent(/^N1CALL2732 km E \(\d+°\) · 10 min ago$/)
  })

  it('draws nothing by itself before the hotspot says the map is on', () => {
    const { container } = render(<LiveMap />)
    expect(container).toBeEmptyDOMElement()
  })

  it('stays away while the map is off or has nothing to pin, loading nothing', () => {
    const { container } = render(<MapSlot />)
    send({ enabled: false }, [{ from: 'N1CALL', mode: 'DMR', lat: 41, lon: -87, t: NOW / 1000 }])
    expect(container).toBeEmptyDOMElement()
    // On, but no location and no position.
    send({}, [])
    expect(container).toBeEmptyDOMElement()
  })
})
