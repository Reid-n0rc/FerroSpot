// The heartbeat bar (docs/ux.md, "Dashboard"): the last 60 minutes as thin
// slots coloured by mode, on the Activity card and the Activity page.
import { useMemo } from 'react'
import type { Call } from '../feed.ts'
import { heartbeat } from '../dashboard/heartbeat.ts'
import { modeKey } from '../statusBar.ts'
import { useMinute } from '../ticker.ts'

export default function HeartbeatBar({ calls }: { calls: readonly Call[] }) {
  // One slot a minute: recompute only when the minute or the calls change.
  const minute = useMinute()
  const hb = useMemo(() => heartbeat(calls, minute * 60_000 + 59_999), [calls, minute])
  return (
    <div className="heartbeat" data-testid="heartbeat">
      <p className="heartbeat-summary">{hb.summary}</p>
      <div className="heartbeat-bar" aria-hidden="true">
        {hb.slots.map((m, i) => (
          <span key={i} data-mode={m ? modeKey(m) : undefined} />
        ))}
      </div>
      <p className="heartbeat-legend" aria-hidden="true">
        <span>60 min ago</span>
        <span>now</span>
      </p>
    </div>
  )
}
