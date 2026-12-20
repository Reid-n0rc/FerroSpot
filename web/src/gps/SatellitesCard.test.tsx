import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { displayPref, DISPLAY_DEFAULTS } from '../prefs/display.ts'
import { decodeGps, gpsStore } from './gps.ts'
import { WIRE } from './fixture.ts'
import LiveSatellites, { SatellitesCard } from './SatellitesCard.tsx'

const gps = (patch: Record<string, unknown> = {}) => decodeGps({ ...WIRE, ...patch })!

afterEach(() => {
  act(() => gpsStore.set(undefined))
  displayPref.set({ ...DISPLAY_DEFAULTS })
  window.localStorage.clear()
})

describe('SatellitesCard', () => {
  it('shows the fix, counts, DOPs, position, locator and clock, and a sky plot with a text alternative', () => {
    render(<SatellitesCard gps={gps()} folded={false} toggle={() => {}} />)
    const card = screen.getByRole('region', { name: 'Satellites' })
    expect(within(card).getByTestId('sat-fix')).toHaveTextContent('3D fix')
    expect(within(card).getByTestId('sat-count')).toHaveTextContent('9 used, 14 visible')
    expect(within(card).getByTestId('sat-dop')).toHaveTextContent('0.9 / 1.6')
    expect(within(card).getByTestId('sat-position')).toHaveTextContent('44.0690° N, 121.3142° W')
    expect(within(card).getByTestId('sat-locator')).toHaveTextContent('CN94ib')
    expect(within(card).getByTestId('sat-clock')).toHaveTextContent('In step')
    expect(within(card).getByRole('img', { name: 'Sky plot: 1 satellite used, 1 more visible. North is up.' })).toBeInTheDocument()
    expect(card.querySelectorAll('circle.sat-used')).toHaveLength(2) // one plotted, one in the legend
    const table = within(card).getByTestId('sat-table')
    expect(within(table).getAllByRole('row').map((r) => r.textContent)).toEqual([
      'PRNSystemElevationAzimuthSignalUsed',
      '2GPS64°41°44 dB-HzYes',
      '18GPS9°255°No',
    ])
  })

  it("gives a visitor the grid square's centre, or nothing", () => {
    const viewer = gps({ fix: { ...WIRE.fix, lat: undefined, lon: undefined } })
    const { rerender } = render(<SatellitesCard gps={viewer} folded={false} toggle={() => {}} />)
    expect(screen.getByTestId('sat-position')).toHaveTextContent('Centre of CN94ib')
    rerender(<SatellitesCard gps={{ ...viewer, precision: 'exact' }} folded={false} toggle={() => {}} />)
    expect(screen.getByTestId('sat-position')).toHaveTextContent('44.0690° N')
    rerender(<SatellitesCard gps={{ ...viewer, location: undefined }} folded={false} toggle={() => {}} />)
    expect(screen.getByTestId('sat-position')).toHaveTextContent('Not shown')
    expect(screen.queryByTestId('sat-locator')).not.toBeInTheDocument()
  })

  it('waits for gpsd, and says when no satellites are reported', () => {
    const { rerender } = render(<SatellitesCard gps={gps({ connection: undefined })} folded={false} toggle={() => {}} />)
    expect(screen.getByText('Waiting for gpsd.')).toBeInTheDocument()
    rerender(<SatellitesCard gps={gps({ satellites: [], fix: undefined, clock: undefined })} folded={false} toggle={() => {}} />)
    expect(screen.getByText('No satellites reported yet.')).toBeInTheDocument()
    expect(screen.getByTestId('sat-dop')).toHaveTextContent('— / —')
    expect(screen.getByTestId('sat-count')).toHaveTextContent('0 used, 0 visible')
  })

  it('folds to the pill, whose accessible name says it all', () => {
    render(<SatellitesCard gps={gps()} folded toggle={() => {}} />)
    const pill = screen.getByTestId('satellites-pill')
    expect(pill).toHaveTextContent('3D · 9/14 · ±4 m')
    expect(pill).toHaveAttribute('title', '3D fix: 9 satellites used of 14 visible, ±4 m')
  })
})

describe('LiveSatellites', () => {
  it('shows only while the hotspot offers it and this browser keeps it', () => {
    const { container } = render(<LiveSatellites />)
    expect(container).toBeEmptyDOMElement()
    act(() => gpsStore.set(gps({ sky_card: false })))
    expect(container).toBeEmptyDOMElement()
    act(() => gpsStore.set(gps()))
    expect(screen.getByRole('region', { name: 'Satellites' })).toBeInTheDocument()

    // The chevron folds it, remembered in the display settings.
    fireEvent.click(screen.getByRole('button', { name: /Satellites/ }))
    expect(displayPref.get().satellites).toBe('folded')
    expect(screen.getByTestId('satellites-pill')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Satellites/ }))
    expect(displayPref.get().satellites).toBe('shown')

    act(() => displayPref.set({ ...displayPref.get(), satellites: 'hidden' }))
    expect(container).toBeEmptyDOMElement()
  })
})
