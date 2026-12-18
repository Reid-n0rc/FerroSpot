import { useState } from 'react'
import { retryNow, useConnectionLost } from './connection.ts'
import ToneIcon from './ToneIcon.tsx'

export const LOST_TITLE = 'Lost contact with the hotspot.'
export const LOST_TEXT =
  'Retrying by itself. Check the hotspot is powered on and connected to your network.'
export const BACK_TEXT = 'Back in contact with the hotspot.'

/** Top-of-page banner on every page while the hotspot can't be reached
 * (#111). It appears after a short grace period, retries on its own, and goes
 * away when contact is back; screen readers hear both changes. */
export default function ConnectionBanner() {
  const lost = useConnectionLost()
  // "Back in contact" for screen readers once the banner goes away. Set
  // during render, as in the System card, so it is never a frame late.
  const [wasLost, setWasLost] = useState(lost)
  const [announcement, setAnnouncement] = useState('')
  if (lost !== wasLost) {
    setWasLost(lost)
    setAnnouncement(lost ? '' : BACK_TEXT)
  }
  return (
    <div className="connection-slot">
      {lost && (
        <div className="connection-banner" role="alert" data-testid="connection-banner">
          <ToneIcon tone="error" />
          <p>
            <strong>{LOST_TITLE}</strong> {LOST_TEXT}
          </p>
          <button type="button" onClick={retryNow}>
            Try now
          </button>
        </div>
      )}
      {/* A plain live region, not role=status: the header's activity slot is the status region. */}
      <div className="visually-hidden" aria-live="polite" data-testid="connection-status">
        {announcement}
      </div>
    </div>
  )
}
