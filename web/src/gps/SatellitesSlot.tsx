// Where the optional Satellites card goes on the dashboard (#284). The card
// and its sky plot load only once the hotspot offers it (`[gps] sky_card`)
// and this browser keeps it, so a dashboard without it loads none of it.
import { lazy, Suspense } from 'react'
import { useDisplayPrefs } from '../prefs/display.ts'
import { useSkyCardOffered } from './gps.ts'

const LiveSatellites = lazy(() => import('./SatellitesCard.tsx'))

export default function SatellitesSlot() {
  const offered = useSkyCardOffered()
  const [{ satellites }] = useDisplayPrefs()
  if (!offered || satellites === 'hidden') return null
  return (
    <Suspense fallback={null}>
      <LiveSatellites />
    </Suspense>
  )
}
