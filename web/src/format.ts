// Display formatting for the live feed. Pure functions, unit-tested.
import type { Call } from './feed.ts'

function parse(iso: string): number | undefined {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? undefined : t
}

/** Local wall-clock time, `HH:MM:SS`. */
export function clock(iso: string): string {
  const t = parse(iso)
  if (t === undefined) return '—'
  return new Date(t).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

/** `just now`, `12 s ago`, `3 min ago`, `2 h ago`, `4 d ago`. */
export function age(iso: string, now: number): string {
  const t = parse(iso)
  if (t === undefined) return 'unknown'
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 2) return 'just now'
  if (s < 60) return `${s} s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

/** `4.2 s`, `1:05`. */
export function seconds(s: number): string {
  if (s < 60) return `${s.toFixed(1)} s`
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}

export const isActive = (c: Call) => c.state === 'start'

/** Duration, or the running time of an active call. */
export function callDuration(c: Call, now: number): string {
  if (c.duration_s !== undefined) return seconds(c.duration_s)
  if (isActive(c)) {
    const t = parse(c.started)
    return t === undefined ? 'active' : seconds(Math.max(0, (now - t) / 1000))
  }
  return '—'
}

/** `DMR TS2`, `YSF`. */
export const callMode = (c: Call) => (c.slot ? `${c.mode} TS${c.slot}` : c.mode)

export const callSource = (c: Call) => (c.source === 'rf' ? 'RF' : 'Net')

/** RSSI (RF calls only). */
export const callRssi = (c: Call) =>
  c.rssi_dbm === undefined ? '—' : `${String(c.rssi_dbm).replace('-', '\u2212')} dBm`

/** Packet loss (network calls only). */
export const callLoss = (c: Call) => (c.loss_pct === undefined ? '—' : `${c.loss_pct.toFixed(1)} %`)

export const callBer = (c: Call) => (c.ber_pct === undefined ? '—' : `${c.ber_pct.toFixed(1)} %`)

/** End states other than a clean end, as shown to the user. */
const END_NOTE: Record<string, string> = {
  lost: 'Lost',
  timeout: 'Timed out',
  rejected: 'Rejected',
  superseded: 'Superseded',
}
export const callNote = (c: Call): string | undefined => END_NOTE[c.state]
