// The System page's API (#126): `GET /api/v1/system`, checked by a decoder
// before the page sees it. Signed in only (decision 53).
import type { RunState } from '../api.ts'
import { getJson } from '../api.ts'
import { cpuPercent } from './model.ts'
import {
  boundedArray,
  bool,
  count,
  DecodeError,
  finite,
  object,
  oneOf,
  optional,
  RUN_STATES,
  text,
  type Decoder,
} from '../decode.ts'

/** How a service's last process ended (`Exit` in system.rs). */
export interface Exit {
  code?: number
  signal?: number
}

export interface SystemService {
  name: string
  state: RunState
  for_secs?: number
  last_exit?: Exit
  restarts: number
}

export interface Disk {
  free_bytes: number
  total_bytes: number
}

export interface Budgets {
  rss_bytes: number
  container_bytes: number
  idle_cpu_percent: number
}

export interface Resources {
  cpu_seconds?: number
  rss_bytes?: number
  open_fds?: number
  uptime_secs: number
  data?: Disk
  budgets: Budgets
}

export type HostFileId = 'dmr_ids' | 'talkgroups' | 'ysf_hosts' | 'fcs_rooms'

export interface HostFileRow {
  file: HostFileId
  source: 'download' | 'image'
  url?: string
  fetched?: number
  checked?: number
  entries?: number
  last_ok?: boolean
}

/** What the server sends. */
export interface SystemReply {
  services: SystemService[]
  resources: Resources
  hostfiles: HostFileRow[]
}

export interface SystemReport extends SystemReply {
  /** CPU use in % of one core since the previous report (since the start
   * for the first), worked out here, not sent. */
  cpu_percent?: number
}

/** A number zero or more (CPU seconds, bytes as a float). */
const amount: Decoder<number> = (v, path) => {
  const n = finite(v, path)
  if (n < 0) throw new DecodeError(path, 'zero or more')
  return n
}

/** A link from the server: only `http(s)://`, never `javascript:`. */
const webLink: Decoder<string> = (v, path) => {
  const s = text(512)(v, path)
  if (!/^https?:\/\//.test(s)) throw new DecodeError(path, 'a web link')
  return s
}

const service = object<SystemService>({
  name: text(),
  state: oneOf(RUN_STATES),
  for_secs: optional(count),
  last_exit: optional(object<Exit>({ code: optional(count), signal: optional(count) })),
  restarts: count,
})

const resources = object<Resources>({
  cpu_seconds: optional(amount),
  rss_bytes: optional(amount),
  open_fds: optional(amount),
  uptime_secs: amount,
  data: optional(object<Disk>({ free_bytes: amount, total_bytes: amount })),
  budgets: object<Budgets>({ rss_bytes: amount, container_bytes: amount, idle_cpu_percent: amount }),
})

const hostfile = object<HostFileRow>({
  file: oneOf<HostFileId>(['dmr_ids', 'talkgroups', 'ysf_hosts', 'fcs_rooms']),
  source: oneOf<'download' | 'image'>(['download', 'image']),
  url: optional(webLink),
  fetched: optional(count),
  checked: optional(count),
  entries: optional(count),
  last_ok: optional(bool),
})

const reportDecoder = object<SystemReply>({
  services: boundedArray(service, 8),
  resources,
  hostfiles: boundedArray(hostfile, 8),
})

export const decodeSystem = (v: unknown): SystemReply => reportDecoder(v, 'system')

export const SYSTEM_PATH = '/api/v1/system'
export const SYSTEM_KEY = 'system'
/** How often the page re-reads it while visible: a few small file reads. */
export const SYSTEM_REFRESH_MS = 5_000

/** The last report's figures, for the CPU use between two reports. */
let previous: Resources | undefined

export async function getSystem(signal?: AbortSignal): Promise<SystemReport> {
  const report = await getJson(SYSTEM_PATH, decodeSystem, signal)
  const cpu = cpuPercent(report.resources, previous)
  previous = report.resources
  return cpu === undefined ? report : { ...report, cpu_percent: cpu }
}

/** Forget the last report (tests). */
export function resetSystem(): void {
  previous = undefined
}
