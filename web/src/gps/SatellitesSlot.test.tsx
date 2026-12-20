import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { DISPLAY_DEFAULTS, displayPref } from '../prefs/display.ts'
import { WIRE } from './fixture.ts'
import { gpsStore, setGps } from './gps.ts'
import SatellitesSlot from './SatellitesSlot.tsx'

afterEach(() => {
  act(() => gpsStore.set(undefined))
  displayPref.set({ ...DISPLAY_DEFAULTS })
})

it('loads the card only while the hotspot offers it and this browser keeps it', async () => {
  const { container } = render(<SatellitesSlot />)
  expect(container).toBeEmptyDOMElement()
  act(() => setGps({ ...WIRE, sky_card: false }))
  expect(container).toBeEmptyDOMElement()
  act(() => setGps(WIRE))
  expect(await screen.findByRole('region', { name: 'Satellites' })).toBeInTheDocument()
  act(() => displayPref.set({ ...displayPref.get(), satellites: 'hidden' }))
  expect(container).toBeEmptyDOMElement()
})
