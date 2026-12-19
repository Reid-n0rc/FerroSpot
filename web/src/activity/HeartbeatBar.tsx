// The heartbeat bar (docs/ux.md, "Dashboard"): the last 60 minutes as thin
// slots coloured by mode, on the Activity card and the Activity page.
// Kerchunks still count; a minute that only had them is drawn dimmed (#178).
import { useMemo } from 'react'
import type { Call } from '../feed.ts'
import { heartbeat } from '../dashboard/heartbeat.ts'
import { useDisplayPrefs } from '../prefs/display.ts'
import { isKerchunk } from './noise.ts'
import { modeKey } from '../statusBar.ts'
import { useMinute } from '../ticker.ts'

export default function HeartbeatBar({ calls }: { calls: readonly Call[] }) {
  // One slot a minute: recompute only when the minute or the calls change.
  const minute = useMinute()
  const [{ kerchunkS }] = useDisplayPrefs()
  const hb = useMemo(
    () => heartbeat(calls, minute * 60_000 + 59_999, 60, (c) => isKerchunk(c, kerchunkS)),
    [calls, minute, kerchunkS],
  )
  return (
    <div className="heartbeat" data-testid="heartbeat">
      <p className="heartbeat-summary">{hb.summary}</p>
      <div className="heartbeat-bar" aria-hidden="true">
        {hb.slots.map((m, i) => (
          <span key={i} data-mode={m ? modeKey(m) : undefined} data-dim={hb.dim[i] || undefined} />
        ))}
      </div>
      <p className="heartbeat-legend" aria-hidden="true">
        <span>60 min ago</span>
        <span>now</span>
      </p>
    </div>
  )
}
