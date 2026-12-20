import { useClock } from './prefs/display.ts'
import { useRestartWaits, waitStatus } from './serviceActivity.ts'
import ToneIcon from './ToneIcon.tsx'

/** Under the status bar on every page while the hotspot holds a service
 * restart back so it doesn't cut off a call (#179): an apply "when idle"
 * or an automatic job such as the DMR ID update. A strip of its own, not a
 * status-bar pill: the bar has no room for a sentence beside a call on air.
 * A plain polite live region (the header's activity slot is the status
 * region), so screen readers hear it once when it appears. */
export default function RestartNotice() {
  const clock = useClock()
  const status = waitStatus(useRestartWaits(), clock)
  return (
    <div className="restart-slot" aria-live="polite" data-testid="restart-notice">
      {status && (
        <p className="restart-notice">
          <ToneIcon tone={status.tone} />
          <span>
            <strong>{status.text}</strong> {status.detail}
          </span>
        </p>
      )}
    </div>
  )
}
