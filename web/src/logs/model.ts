// The Logs page's data (#28, decision 63): the services' log lines as the
// typed stream's `log` topic sends them, a bounded buffer, the filters and
// the text a copy or download gets. Pure functions, unit-tested.
//
// The server masks every line before it keeps it (`stream/log.rs`), so
// nothing here has to hide a credential: what the page shows, copies and
// downloads is what the server sent.

export type LogLevel = 'debug' | 'info' | 'warning' | 'error'

export interface LogLine {
  /** Milliseconds since the epoch, when the hotspot got the line. */
  t: number
  service: string
  level: LogLevel
  message: string
  /** FerroSpot's own lines: the Rust module that wrote it. */
  target?: string
}

/** The services with a log, in the server's order (`log::SERVICES`), and the
 * name the page shows for each: the program's own name, never translated. */
export const SERVICES: readonly (readonly [id: string, name: string])[] = [
  ['mmdvm-host', 'MMDVM-Host'],
  ['dmr-gateway', 'DMRGateway'],
  ['ysf-gateway', 'YSFGateway'],
  ['mmdvm-display', 'MMDVM-Display'],
  ['mosquitto', 'Mosquitto'],
  ['ferrospot', 'FerroSpot'],
]

/** The name of service `id`, or the id itself for one the page doesn't know. */
export const serviceName = (id: string): string => SERVICES.find(([s]) => s === id)?.[1] ?? id

export const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warning', 'error']

const RANK: Readonly<Record<LogLevel, number>> = { debug: 0, info: 1, warning: 2, error: 3 }

/** Lines the page keeps: the server's whole history (6 × 300) and then some
 * live ones. The oldest go first. */
export const CLIENT_MAX = 3000

/** Longest search text. */
export const SEARCH_MAX = 100

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** One line from the stream, checked; `undefined` for anything else, so one
 * bad line never breaks the page. */
export function decodeLogLine(v: unknown): LogLine | undefined {
  if (!isObject(v)) return undefined
  const { t, service, level, message, target } = v
  if (typeof t !== 'number' || !Number.isFinite(t)) return undefined
  if (typeof service !== 'string' || service === '' || typeof message !== 'string') return undefined
  if (typeof level !== 'string' || !LEVELS.includes(level as LogLevel)) return undefined
  return {
    t,
    service,
    level: level as LogLevel,
    message,
    ...(typeof target === 'string' && target !== '' && { target }),
  }
}

/** The lines in a list from the stream (the snapshot's `logs`), oldest first. */
export function decodeLogLines(v: unknown): LogLine[] {
  if (!Array.isArray(v)) return []
  const out: LogLine[] = []
  for (const item of v) {
    const line = decodeLogLine(item)
    if (line) out.push(line)
  }
  return out
}

/** `lines` with `more` added at the end, at most `max` long. */
export function appendCapped(lines: readonly LogLine[], more: readonly LogLine[], max = CLIENT_MAX): LogLine[] {
  const all = more.length === 0 ? [...lines] : [...lines, ...more]
  return all.length > max ? all.slice(all.length - max) : all
}

export interface LogFilters {
  /** A service id, or '' for every service. */
  service: string
  /** The lowest level shown. */
  level: LogLevel
  /** Text the line contains, any case. */
  q: string
}

/** Info and up: MMDVM-Host's debug lines are many and rarely needed. */
export const DEFAULT_FILTERS: LogFilters = { service: '', level: 'info', q: '' }

export const isFiltered = (f: LogFilters): boolean =>
  f.service !== DEFAULT_FILTERS.service || f.level !== DEFAULT_FILTERS.level || f.q.trim() !== ''

/** The lines the filters let through, in order. */
export function filterLines(lines: readonly LogLine[], f: LogFilters): LogLine[] {
  const min = RANK[f.level]
  const q = f.q.trim().toLowerCase()
  return lines.filter(
    (l) =>
      RANK[l.level] >= min &&
      (f.service === '' || l.service === f.service) &&
      (q === '' || l.message.toLowerCase().includes(q) || serviceName(l.service).toLowerCase().includes(q)),
  )
}

/** The filters in a page URL's query (`?service=dmr-gateway&level=warning&q=login`),
 * so a link can open the page on one service's log. Anything unknown is the
 * default. */
export function parseFilters(search: string): LogFilters {
  const p = new URLSearchParams(search)
  const service = p.get('service') ?? ''
  const level = p.get('level') ?? ''
  return {
    service: SERVICES.some(([s]) => s === service) ? service : DEFAULT_FILTERS.service,
    level: LEVELS.includes(level as LogLevel) ? (level as LogLevel) : DEFAULT_FILTERS.level,
    q: (p.get('q') ?? '').slice(0, SEARCH_MAX),
  }
}

/** The query for `f`, `''` for the defaults. */
export function filtersQuery(f: LogFilters): string {
  const p = new URLSearchParams()
  if (f.service !== DEFAULT_FILTERS.service) p.set('service', f.service)
  if (f.level !== DEFAULT_FILTERS.level) p.set('level', f.level)
  if (f.q !== '') p.set('q', f.q)
  const s = p.toString()
  return s === '' ? '' : `?${s}`
}

/** A line's time as ISO 8601 with milliseconds: in UTC (`…Z`) or in this
 * device's time zone with its offset (`…-06:00`). For copies and downloads,
 * which other tools read. */
export function isoTime(t: number, utc: boolean): string {
  const d = new Date(t)
  if (utc) return d.toISOString()
  const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`
  )
}

/** One line as plain text, the way a copy or download has it:
 * `2026-12-19T16:40:00.123Z DMRGateway warning Login to the master failed`. */
export function lineText(l: LogLine, utc: boolean): string {
  return `${isoTime(l.t, utc)} ${serviceName(l.service)} ${l.level} ${l.message}`
}

/** The lines as a text file, one per line, ending with a newline. */
export function linesText(lines: readonly LogLine[], utc: boolean): string {
  return lines.map((l) => lineText(l, utc) + '\n').join('')
}

/** A download's file name: `ferrospot-logs-<host>-20261219-1640.txt`, the
 * host name cut to letters, digits and dashes. */
export function downloadName(host: string | undefined, now: number): string {
  const d = new Date(now)
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
  const name = (host ?? '').replace(/[^A-Za-z0-9-]+/g, '').slice(0, 32)
  return `ferrospot-logs-${name === '' ? '' : `${name}-`}${stamp}.txt`
}

/** How many of `lines` are warnings or errors. */
export const problems = (lines: readonly LogLine[]): number =>
  lines.reduce((n, l) => n + (RANK[l.level] >= RANK.warning ? 1 : 0), 0)
