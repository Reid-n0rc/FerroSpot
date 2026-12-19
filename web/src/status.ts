// Map API results to display status: a tone (colour + symbol) and text, so
// status never relies on colour alone.
import type { ConfigStatus, Health } from './api.ts'
import { describeConfigErrors } from './configErrors.ts'
import type { FeedOf } from './feed.ts'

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
            detail: `Version ${health.data.version}`,
          }
        : {
            tone: 'warn',
            text: 'Degraded',
            detail: `Reports “${health.data.status}”`,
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

export function ysfLinkStatus(feed: FeedOf<'ysf_link'>): Status {
  const s = feed.snapshot
  if (!s) return { tone: 'pending', text: 'Waiting' }
  if (s.ysf_link) return { tone: 'ok', text: `Linked to ${s.ysf_link}` }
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
  return { tone: worst, text: n === 1 ? '1 problem' : `${n} problems` }
}

/** Whether a group needs attention (shown expanded and first). */
export const isDegraded = (s: Status) => s.tone === 'warn' || s.tone === 'error'
