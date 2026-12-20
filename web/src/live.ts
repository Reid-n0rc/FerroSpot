// The Live pill (#187, docs/ux.md "Status bar"): whether this page is in
// contact with its hotspot right now, from the stream's heartbeat. Pure and
// unit-tested; LivePill.tsx draws it.
import type { Link } from './connection.ts'
import type { StreamState } from './feed.ts'
import { fixed } from './format.ts'
import { t } from './i18n/index.ts'
import type { Status } from './status.ts'

export type LiveState = 'connecting' | 'live' | 'stale' | 'reconnecting' | 'offline'

/** Live: an event within two heartbeat intervals. Stale: none for longer.
 * Offline: contact lost (after the grace period) or none for 30 s.
 * Reconnecting: the stream failed and is retrying, within the grace period. */
export function liveState(
  stream: StreamState,
  lost: boolean,
  link: Pick<Link, 'stale' | 'silent'>,
): LiveState {
  if (lost || link.silent) return 'offline'
  if (stream === 'error') return 'reconnecting'
  if (stream === 'connecting') return 'connecting'
  return link.stale ? 'stale' : 'live'
}

/** "1 second", "12 seconds", "3 minutes". */
export function agoText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 120 ? t('live.agoSeconds', { n: s }) : t('live.agoMinutes', { n: Math.floor(s / 60) })
}

/** The pill's chip: icon and words for every state, never colour alone. */
export function liveStatus(state: LiveState, sinceEventMs?: number): Status {
  switch (state) {
    case 'live':
      return { tone: 'ok', text: 'Live' }
    case 'stale':
      return {
        tone: 'warn',
        text: 'Stale',
        detail: t('live.staleDetail', {
          quiet: sinceEventMs === undefined ? 'no' : 'yes',
          ago: sinceEventMs === undefined ? '' : agoText(sinceEventMs),
        }),
      }
    case 'offline':
      return {
        tone: 'error',
        text: 'Offline',
        detail: 'Lost contact with the hotspot. Retrying by itself; Try now to retry at once.',
      }
    case 'reconnecting':
      return { tone: 'warn', text: 'Reconnecting', detail: 'Reconnecting to the hotspot…' }
    case 'connecting':
      return { tone: 'pending', text: 'Connecting' }
  }
}

/** The pill's accessible name: "Live connection, last update 2 seconds ago". */
export function liveLabel(state: LiveState, sinceEventMs?: number): string {
  const known = sinceEventMs !== undefined && state !== 'connecting'
  return t('live.label', { state, known: known ? 'yes' : 'no', ago: known ? agoText(sinceEventMs) : '' })
}

/** What the live region says when the state changes to `state` (from a
 * stale one if `wasStale`): only the stream going stale and coming back.
 * Offline and back are the lost-contact banner's to announce
 * (ConnectionBanner.tsx). */
export function liveAnnouncement(state: LiveState, wasStale: boolean): string {
  if (state === 'stale') return 'Connection stale: values may be out of date'
  if (state === 'live' && wasStale) return 'Connection live again'
  return ''
}

/** The hotspot's clock against this device's, from the last heartbeat.
 * Within a second counts as in step (the heartbeat's own travel time). */
export function skewText(skewMs?: number): string {
  if (skewMs === undefined) return 'Not known yet'
  if (Math.abs(skewMs) < 1000) return 'In step with this device'
  const s = Math.abs(skewMs) / 1000
  const amount = s < 120 ? t('format.seconds', { s: fixed(s, 1) }) : t('live.skewMinutes', { n: Math.round(s / 60) })
  return t('live.skew', { dir: skewMs > 0 ? 'ahead' : 'behind', amount })
}
