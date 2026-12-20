// Whether the dashboard shows the Satellites card (#284): the hotspot offers
// it (`[gps] sky_card`) and this browser keeps it. The desktop grid's slot
// and the phone/tablet pager (decision 81) both ask.
import { useDisplayPrefs } from '../prefs/display.ts'
import { useSkyCardOffered } from './gps.ts'

export function useSatellitesShown(): boolean {
  const offered = useSkyCardOffered()
  const [{ satellites }] = useDisplayPrefs()
  return offered && satellites !== 'hidden'
}
