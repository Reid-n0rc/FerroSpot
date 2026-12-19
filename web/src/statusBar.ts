// What the status bar shows (docs/ux.md, "Status bar"), derived from the live
// feed snapshot. Pure, unit-tested; StatusBar.tsx only draws it.
import { callsOf, type Call, type Feed } from './feed.ts'
import { callDuration, callMode, isActive } from './format.ts'
import { dmrNetworkStatus, feedStatus, modemStatus, summaryStatus, type Status } from './status.ts'

/** RX: the hotspot hears a station on RF. TX: it transmits a network call on
 * RF (the ham convention: TX red, RX green). */
export type Direction = 'RX' | 'TX'

export type NowSlot =
  | { active: false; text: string }
  | {
      active: true
      dir: Direction
      mode: string
      /** Lower-case mode name for the hue token (`--mode-dmr`). */
      modeKey: string
      from: string
      to: string
      timer: string
    }

export interface LinkPill {
  id: 'dmr' | 'ysf'
  label: string
  status: Status
}

export interface StatusBarModel {
  now: NowSlot
  modem: Status
  links: LinkPill[]
  connection: Status
  /** A problem behind a live stream (the broker unreachable, an unreadable
   * frame), for its own pill next to the Live pill; `undefined` when none. */
  feedProblem?: Status
  /** One pill for phones: the worst of modem, links and connection. */
  health: Status
}

export const direction = (c: Call): Direction => (c.source === 'rf' ? 'RX' : 'TX')

/** Lower-case key for a mode's hue: `DMR` → `dmr`, `D-Star` → `dstar`. */
export const modeKey = (mode: string) => mode.toLowerCase().replace(/[^a-z0-9]/g, '')

export function nowSlot(feed: Feed, now: number): NowSlot {
  const call = callsOf(feed.snapshot).find(isActive)
  if (!call) return { active: false, text: 'Idle' }
  return {
    active: true,
    dir: direction(call),
    mode: callMode(call),
    modeKey: modeKey(call.mode),
    from: call.from,
    to: call.to,
    timer: callDuration(call, now),
  }
}

/** DMR: the network login state (#193), or whether DMRGateway is talking
 * at all before it reports one. YSF: the linked reflector. */
export function linkPills(feed: Feed): LinkPill[] {
  const s = feed.snapshot
  if (!s) {
    const waiting: Status = { tone: 'pending', text: 'Waiting' }
    return [
      { id: 'dmr', label: 'DMR', status: waiting },
      { id: 'ysf', label: 'YSF', status: waiting },
    ]
  }
  const dmr = dmrNetworkStatus(feed, true)
  const ysf: Status = s.ysf_link
    ? { tone: 'ok', text: s.ysf_link }
    : { tone: 'pending', text: 'Unlinked' }
  return [
    { id: 'dmr', label: 'DMR', status: dmr },
    { id: 'ysf', label: 'YSF', status: ysf },
  ]
}

/** The connection slot: the app's shared connection state (connection.ts,
 * #111). `lost`: contact has been lost past the grace period, so the
 * lost-contact banner is up and every value on screen is the last known one. */
export function connectionStatus(feed: Feed, lost: boolean): Status {
  if (lost) {
    return {
      tone: 'error',
      text: 'Not live',
      detail: 'Lost contact with the hotspot. Retrying by itself.',
    }
  }
  if (feed.stream === 'error') {
    return { tone: 'warn', text: 'Reconnecting', detail: 'Reconnecting to the hotspot…' }
  }
  return feedStatus(feed)
}

export function statusBarModel(feed: Feed, now: number, lost = false): StatusBarModel {
  const modem = modemStatus(feed)
  const links = linkPills(feed)
  const connection = connectionStatus(feed, lost)
  // Not being linked is a choice, not a fault: links only count when they warn.
  const linkFaults = links.map((l) => l.status).filter((st) => st.tone !== 'pending')
  const summary = summaryStatus([modem, connection, ...linkFaults])
  const feedOnly = feedStatus(feed)
  const feedProblem =
    feed.stream === 'open' && feed.snapshot && feedOnly.tone !== 'ok' ? feedOnly : undefined
  return {
    now: nowSlot(feed, now),
    modem,
    links,
    connection,
    ...(feedProblem && { feedProblem }),
    health: summary.tone === 'ok' ? { tone: 'ok', text: 'Healthy' } : summary,
  }
}
