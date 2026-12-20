// Map API results to display status: a tone (colour + symbol) and text, so
// status never relies on colour alone.
import type { ConfigStatus, Health } from './api.ts'
import { describeConfigErrors } from './configErrors.ts'
import type { FeedOf, NetworkLink } from './feed.ts'
import { t } from './i18n/index.ts'

export type Load<T> =
  | { state: 'loading' }
  | { state: 'ok'; data: T }
  | { state: 'error'; message: string }

export type Tone = 'ok' | 'warn' | 'error' | 'pending'

export interface Status {
  tone: Tone
  text: string
  detail?: string
}

export function healthStatus(health: Load<Health>): Status {
  switch (health.state) {
    case 'loading':
      return { tone: 'pending', text: 'Checking' }
    case 'error':
      return { tone: 'error', text: 'Unreachable', detail: health.message }
    case 'ok':
      return health.data.status === 'ok'
        ? {
            tone: 'ok',
            text: 'Online',
            detail: t('status.version', { version: health.data.version }),
          }
        : {
            tone: 'warn',
            text: 'Degraded',
            detail: t('status.reports', { status: health.data.status }),
          }
  }
}

export function configStatus(config: Load<ConfigStatus>): Status {
  switch (config.state) {
    case 'loading':
      return { tone: 'pending', text: 'Checking' }
    case 'error':
      return { tone: 'error', text: 'Unavailable', detail: config.message }
    case 'ok':
      if (!config.data.present) {
        return {
          tone: 'warn',
          text: 'Not configured',
          detail: 'No config file yet',
        }
      }
      if (!config.data.valid) {
        return {
          tone: 'error',
          text: 'Invalid',
          detail:
            describeConfigErrors(config.data.errors, config.data.more) ?? config.data.error ?? 'Unknown error',
        }
      }
      {
        const warning = describeConfigErrors(config.data.warnings)
        if (warning) return { tone: 'warn', text: 'Needs attention', detail: warning }
      }
      return { tone: 'ok', text: 'Valid' }
  }
}

/** The live feed: browser ↔ server stream, and server ↔ MQTT broker. */
export function feedStatus(feed: FeedOf<'connected'>): Status {
  if (feed.stream === 'error') {
    return {
      tone: 'error',
      text: 'Disconnected',
      detail: 'Reconnecting to the server…',
    }
  }
  if (feed.unreadable) {
    return {
      tone: 'warn',
      text: 'Unreadable update',
      detail: feed.snapshot
        ? 'Showing the last good data. Reload the page; if this keeps happening, update FerroSpot.'
        : 'Reload the page; if this keeps happening, update FerroSpot.',
    }
  }
  if (!feed.snapshot) return { tone: 'pending', text: 'Connecting' }
  if (!feed.snapshot.connected) {
    return {
      tone: 'warn',
      text: 'Broker unreachable',
      detail: 'No MQTT connection',
    }
  }
  return { tone: 'ok', text: 'Live' }
}

export function modemStatus(feed: FeedOf<'modem_open' | 'modem_problem'>): Status {
  const s = feed.snapshot
  if (!s) return { tone: 'pending', text: 'Waiting' }
  if (s.modem_open === undefined) {
    return {
      tone: 'pending',
      text: 'No report yet',
      detail: 'MMDVM-Host reports the modem when it opens it',
    }
  }
  const detail = s.modem_problem
  return s.modem_open
    ? { tone: detail ? 'warn' : 'ok', text: 'Open', ...(detail && { detail }) }
    : { tone: 'error', text: 'Closed', ...(detail && { detail }) }
}

/** MMDVM-Host's mode: idle, a digital mode in use, or a fault/lockout. */
export function modeStatus(feed: FeedOf<'mode'>): Status {
  const mode = feed.snapshot?.mode
  if (!mode) return { tone: 'pending', text: 'Unknown' }
  switch (mode.toLowerCase()) {
    case 'idle':
      return { tone: 'pending', text: 'Idle' }
    case 'error':
      return { tone: 'error', text: 'Error' }
    case 'lockout':
      return { tone: 'warn', text: 'Lockout' }
    default:
      return { tone: 'ok', text: mode }
  }
}

/** A DMR network's login state; upstream's `linking` is the logged-in state. */
export function networkState(link: NetworkLink): string {
  return link.state ?? (link.action === 'linking' ? 'logged_in' : link.action)
}

/** Why a DMR network isn't logged in, from the `link` reason, with a next step. */
export const NETWORK_REASONS: Record<string, string> = {
  auth: 'The network refused the password. Check the password in Settings → Networks.',
  login: 'The network refused the login. Check the DMR ID and the network in Settings → Networks.',
  config: 'The network refused the hotspot’s settings. Check the network’s options in Settings → Networks.',
  session: 'The network dropped the session. Wait: the hotspot logs in again by itself.',
  closed: 'The network closed the connection. Wait: the hotspot logs in again by itself.',
  timeout: 'No answer from the network. Check the internet connection; the hotspot keeps trying.',
  socket: 'Could not reach the network. Check the internet connection; the hotspot keeps trying.',
  lookup: 'Could not find the network’s address. Check the server name in Settings → Networks.',
  stopped: 'The DMR gateway stopped. Wait for it to start again, or check System → Services.',
  starting: 'The DMR gateway is starting. Wait a few seconds for it to log in.',
}

export const SEE_NETWORKS = 'Check the network in Settings → Networks.'

/** DMR network login (#193), for the Networks card and the status bar.
 * `short`: the status bar's pill text (the network name when logged in). */
export function dmrNetworkStatus(
  feed: FeedOf<'dmr_networks' | 'services'>,
  short = false,
): Status {
  const s = feed.snapshot
  if (!s) return { tone: 'pending', text: 'Waiting' }
  const nets = Object.entries(s.dmr_networks ?? {})
  if (nets.length === 0) {
    return s.services?.['dmr-gateway']
      ? short
        ? { tone: 'ok', text: 'Gateway up' }
        : { tone: 'ok', text: 'Gateway reporting', detail: 'Login state not reported yet' }
      : { tone: 'pending', text: 'No report' }
  }
  const down = nets.filter(([, l]) => networkState(l) !== 'logged_in')
  const names = (list: typeof nets) => list.map(([n]) => n).join(', ')
  if (down.length === 0) {
    return short ? { tone: 'ok', text: names(nets) } : { tone: 'ok', text: 'Logged in', detail: names(nets) }
  }
  const [name, link] = down[0]!
  const reason = (link.reason && NETWORK_REASONS[link.reason]) || SEE_NETWORKS
  const detail = t('status.networkDown', { name, others: down.length - 1, reason })
  return networkState(link) === 'failed'
    ? { tone: 'error', text: 'Login failed', detail }
    : { tone: 'warn', text: 'Not logged in', detail }
}

export function ysfLinkStatus(feed: FeedOf<'ysf_link'>): Status {
  const s = feed.snapshot
  if (!s) return { tone: 'pending', text: 'Waiting' }
  if (s.ysf_link) return { tone: 'ok', text: t('status.ysfLinked', { reflector: s.ysf_link }) }
  return { tone: 'pending', text: 'Not linked' }
}

const TONE_RANK: Record<Tone, number> = { ok: 0, pending: 1, warn: 2, error: 3 }

/** One line for a group of statuses: "All OK", "Checking", or how many need a look (worst tone wins). */
export function summaryStatus(statuses: Status[]): Status {
  const worst = statuses.reduce<Tone>(
    (w, s) => (TONE_RANK[s.tone] > TONE_RANK[w] ? s.tone : w),
    'ok',
  )
  if (worst === 'ok') return { tone: 'ok', text: 'All OK' }
  if (worst === 'pending') return { tone: 'pending', text: 'Checking' }
  const n = statuses.filter((s) => s.tone === 'warn' || s.tone === 'error').length
  return { tone: worst, text: t('status.problems', { count: n }) }
}

/** Whether a group needs attention (shown expanded and first). */
export const isDegraded = (s: Status) => s.tone === 'warn' || s.tone === 'error'
