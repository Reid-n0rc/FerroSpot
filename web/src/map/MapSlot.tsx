// Where the Map card goes on the dashboard (#176). The card, Leaflet and its
// CSS load only while the hotspot shows the map (`[web.map] enabled`), so a
// dashboard without it loads none of them (NFR-1).
import { Suspense } from 'react'
import { lazyPage } from '../chunk.ts'
import { useMapShown } from './shown.ts'

const LiveMap = lazyPage(() => import('./MapCard.tsx'))

export default function MapSlot() {
  if (!useMapShown()) return null
  return (
    <Suspense fallback={null}>
      <LiveMap />
    </Suspense>
  )
}
