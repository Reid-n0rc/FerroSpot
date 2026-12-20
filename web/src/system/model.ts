// The System page's wording and arithmetic (#126): pure functions, so the
// page only lays them out.
import { t } from '../i18n/index.ts'
import type { Status } from '../status.ts'
import type { Exit, HostFileId, HostFileRow, Resources } from './api.ts'

/** The Logs page's id for each s6 service (`log::SERVICES`). */
export const LOG_ID: Readonly<Record<string, string>> = {
  mosquitto: 'mosquitto',
  'mmdvm-host': 'mmdvm-host',
  dmrgateway: 'dmr-gateway',
  ysfgateway: 'ysf-gateway',
  'mmdvm-display': 'mmdvm-display',
}

/** Each s6 service under the program's own name (never translated). */
export const SERVICE_NAME: Readonly<Record<string, string>> = {
  mosquitto: 'Mosquitto',
  'mmdvm-host': 'MMDVM-Host',
  dmrgateway: 'DMRGateway',
  ysfgateway: 'YSFGateway',
  'mmdvm-display': 'MMDVM-Display',
}

/** The usual signal names; others by number. */
const SIGNALS: Readonly<Record<number, string>> = {
  1: 'SIGHUP',
  2: 'SIGINT',
  6: 'SIGABRT',
  9: 'SIGKILL',
  11: 'SIGSEGV',
  15: 'SIGTERM',
}

/** How the last process ended, in words. */
export function exitText(exit: Exit): string {
  if (exit.signal !== undefined) {
    return t('system.exit.signal', { signal: SIGNALS[exit.signal] ?? String(exit.signal) })
  }
  return t('system.exit.code', { code: exit.code ?? 0 })
}

/** `512 KiB`, `12.3 MiB`, `4.1 GiB`. */
export function bytes(n: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  const digits = i === 0 || v >= 100 ? 0 : 1
  // `40 MiB`, not `40.0 MiB`.
  return t('system.bytes', { amount: v.toFixed(digits).replace(/\.0$/, ''), unit: units[i] ?? 'B' })
}

/** `3 d 4 h`, `5 h 12 min`, `8 min`, `42 s`. */
export function duration(secs: number): string {
  const s = Math.floor(secs)
  const d = Math.floor(s / 86_400)
  const h = Math.floor((s % 86_400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return t('system.duration.days', { d, h })
  if (h > 0) return t('system.duration.hours', { h, m })
  if (m > 0) return t('system.duration.minutes', { m })
  return t('system.duration.seconds', { s })
}

/** The TCXO frequency in a firmware description (`… 14.7456MHz …`). */
export function tcxo(firmware: string | undefined): string | undefined {
  const m = firmware?.match(/\b(\d{1,2}\.\d{2,4})\s?MHz\b/i)
  return m ? `${m[1]} MHz` : undefined
}

/** CPU use, in % of one core, between two reports; since the start for
 * the first one. */
export function cpuPercent(cur: Resources, prev?: Resources): number | undefined {
  if (cur.cpu_seconds === undefined) return undefined
  if (prev?.cpu_seconds !== undefined && cur.uptime_secs > prev.uptime_secs) {
    const used = cur.cpu_seconds - prev.cpu_seconds
    return Math.max(0, (used / (cur.uptime_secs - prev.uptime_secs)) * 100)
  }
  if (cur.uptime_secs <= 0) return undefined
  return (cur.cpu_seconds / cur.uptime_secs) * 100
}

/** Each host file's name as the page shows it. */
export function hostFileName(file: HostFileId): string {
  switch (file) {
    case 'dmr_ids':
      return t('system.hostfiles.name.dmrIds')
    case 'talkgroups':
      return t('system.hostfiles.name.talkgroups')
    case 'ysf_hosts':
      return t('system.hostfiles.name.ysfHosts')
    case 'fcs_rooms':
      return t('system.hostfiles.name.fcsRooms')
  }
}

/** After how long without a confirmed copy a downloaded list is stale:
 * three missed daily checks, two missed weekly ones (decision 12). */
const STALE_AFTER_SECS: Partial<Record<HostFileId, number>> = {
  dmr_ids: 3 * 86_400,
  talkgroups: 14 * 86_400,
}

/** A host file's state: missing, failed last time, stale, or fine. */
export function hostFileStatus(row: HostFileRow, nowMs: number): Status {
  if (row.entries === undefined) {
    return row.source === 'image'
      ? { tone: 'warn', text: t('system.hostfiles.state.missing') }
      : { tone: 'pending', text: t('system.hostfiles.state.notYet') }
  }
  if (row.last_ok === false) return { tone: 'warn', text: t('system.hostfiles.state.failed') }
  const stale = STALE_AFTER_SECS[row.file]
  const seen = row.checked ?? row.fetched
  if (stale !== undefined && seen !== undefined && nowMs / 1000 - seen > stale) {
    return { tone: 'warn', text: t('system.hostfiles.state.stale') }
  }
  return { tone: 'ok', text: row.source === 'image' ? t('system.hostfiles.state.shipped') : t('system.hostfiles.state.current') }
}

/** Where a host file comes from, in words. */
export function hostFileSource(row: HostFileRow): string {
  if (row.source === 'image') return t('system.hostfiles.source.image')
  if (row.url === undefined) return t('system.hostfiles.source.off')
  try {
    return t('system.hostfiles.source.download', { host: new URL(row.url).host })
  } catch {
    return t('system.hostfiles.source.off')
  }
}
