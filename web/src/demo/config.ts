// The demo's config API (decision 21, #40): the settings pages run on a
// made-up hotspot whose config lives in this tab only. Validation checks a
// few settings the way the server words them, the preview diffs the draft
// against what was applied and names the services the server would
// restart, and `?when=idle` waits for the scenario's call to end. Nothing
// leaves the browser. Callsigns, IDs and passwords are made up.
import schema from '../fixtures/config-schema.json'
import { PLACEHOLDER } from '../settings/model.ts'
import { isTable, parseToml, stringifyToml, type Doc, type Value } from '../settings/toml.ts'
import { snapshotAt } from './scenario.ts'

export const DEMO_CONFIG = `[station]
callsign = "N0CALL"
dmr_id = 1234567
duplex = true
location = "Springfield, IL"
description = "FerroSpot demo hotspot"
latitude = 39.7817
longitude = -89.6501

[station.cw_id]
enabled = true
interval_min = 10

[modem]
kind = "serial"
port = "/dev/ttyAMA0"
speed = 115200

[rf]
rx_frequency_hz = 438800000
tx_frequency_hz = 433800000
region = "itu2"

[dmr]
enabled = true
color_code = 1

[[dmr.networks]]
name = "BM"
address = "demo.master.example"
port = 62031
password = "demo-password"
id = 123456701
pass_all_tg = [1, 2]
pass_all_pc = [1, 2]

[ysf]
enabled = true
startup = "DEMO-REFLECTOR"

[gps]
enabled = true
host = "gpsd.local"
port = 2947
sky_card = true
`

/** The secrets the server never sends back (`writeOnly` in the schema). */
const SECRET = /^(dmr\.networks\[\d+\]\.password|mqtt\.password)$/

let saved: Doc = parseToml(DEMO_CONFIG)

/** Back to the demo's own config (tests). */
export function resetDemoConfig(): void {
  saved = parseToml(DEMO_CONFIG)
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Every setting as `path → value`, lists of tables by entry. */
function flatten(v: Value | undefined, path: string, out: Map<string, Value>): Map<string, Value> {
  if (isTable(v)) {
    for (const [k, x] of Object.entries(v)) flatten(x, path ? `${path}.${k}` : k, out)
  } else if (Array.isArray(v) && v.length > 0 && v.every(isTable)) {
    v.forEach((x, i) => flatten(x, `${path}[${i}]`, out))
  } else if (v !== undefined) {
    out.set(path, v)
  }
  return out
}

/** With each placeholder replaced by the stored secret, as `secrets.rs` does. */
function restore(doc: Doc): Doc {
  const out = structuredClone(doc)
  const nets = isTable(out.dmr) && Array.isArray(out.dmr.networks) ? out.dmr.networks : []
  const old = isTable(saved.dmr) && Array.isArray(saved.dmr.networks) ? saved.dmr.networks : []
  for (const n of nets) {
    if (!isTable(n) || n.password !== PLACEHOLDER) continue
    const before = old.find((o) => isTable(o) && o.name === n.name && o.address === n.address)
    n.password = isTable(before) ? before.password : undefined
  }
  return out
}

/** The config as `GET /api/v1/config` shows it: secrets as placeholders. */
function shown(doc: Doc): string {
  const out = structuredClone(doc)
  const nets = isTable(out.dmr) && Array.isArray(out.dmr.networks) ? out.dmr.networks : []
  for (const n of nets) if (isTable(n) && n.password !== undefined) n.password = PLACEHOLDER
  return stringifyToml(out, (p) => p === 'station.latitude' || p === 'station.longitude')
}

interface Diagnostic {
  path: string
  message: string
  kind: string
  hint?: string
}

/** A few of the server's checks, in its words (`validate.rs`). */
export function demoCheck(doc: Doc): Diagnostic[] {
  const errors: Diagnostic[] = []
  const station = isTable(doc.station) ? doc.station : {}
  if (typeof station.callsign !== 'string' || !/^[A-Z0-9]{3,8}$/.test(station.callsign)) {
    errors.push({
      path: 'station.callsign',
      kind: 'invalid_value',
      message: 'must be 3 to 8 upper-case letters and digits',
      hint: 'Enter your licence callsign in capitals, e.g. N0CALL.',
    })
  }
  const id = station.dmr_id
  if (typeof id !== 'number' || id < 1 || id > 16_777_215) {
    errors.push({ path: 'station.dmr_id', kind: 'out_of_range', message: 'must be from 1 to 16777215', hint: 'Enter the 7-digit DMR ID from RadioID.net.' })
  }
  const rf = isTable(doc.rf) ? doc.rf : {}
  for (const key of ['rx_frequency_hz', 'tx_frequency_hz']) {
    const f = rf[key]
    if (typeof f !== 'number' || f < 1 || f > 2_000_000_000) {
      errors.push({ path: `rf.${key}`, kind: 'out_of_range', message: 'must be from 1 Hz to 2 GHz', hint: 'Enter the frequency in MHz, e.g. 438.8.' })
    }
  }
  const nets = isTable(doc.dmr) && Array.isArray(doc.dmr.networks) ? doc.dmr.networks : []
  nets.forEach((n, i) => {
    if (isTable(n) && (typeof n.name !== 'string' || n.name.trim() === '')) {
      errors.push({ path: `dmr.networks[${i}].name`, kind: 'missing_key', message: 'must not be empty', hint: 'Give the network a short name, e.g. BM.' })
    }
    if (isTable(n) && (typeof n.address !== 'string' || n.address.trim() === '')) {
      errors.push({ path: `dmr.networks[${i}].address`, kind: 'missing_key', message: 'must not be empty', hint: "Enter the master server from the network's self-care page." })
    }
  })
  return errors
}

/** Which services a changed setting restarts (`apply/impact.rs`, roughly). */
function restartsFor(path: string): string[] {
  if (path.startsWith('dmr.networks')) return ['dmrgateway']
  if (path.startsWith('station.')) return ['mmdvm-host', 'dmrgateway', 'ysfgateway']
  if (/^(rf|modem)\./.test(path)) return ['mmdvm-host']
  if (path.startsWith('dmr.')) return ['mmdvm-host', 'dmrgateway']
  if (path.startsWith('ysf.')) return ['mmdvm-host', 'ysfgateway']
  if (path.startsWith('mqtt.')) return ['mosquitto', 'mmdvm-host', 'dmrgateway', 'ysfgateway']
  return []
}

const ORDER = ['mosquitto', 'mmdvm-host', 'dmrgateway', 'ysfgateway', 'mmdvm-display']

/** The modes a restart of these services interrupts (`apply/idle.rs`). */
function interrupted(restarts: string[]): string[] {
  const modes = new Set<string>()
  for (const s of restarts) {
    if (s === 'dmrgateway') modes.add('DMR')
    else if (s === 'ysfgateway') modes.add('YSF')
    else if (s !== 'mmdvm-display') ['DMR', 'YSF'].forEach((m) => modes.add(m))
  }
  return [...modes]
}

/** The modes with a call on air in the scenario now. */
function onAir(now: number): string[] {
  return [...new Set(snapshotAt(now).last_heard.filter((c) => c.state === 'start').map((c) => c.mode))]
}

export function demoPreview(candidate: Doc, now: number) {
  const before = flatten(saved, '', new Map())
  const after = flatten(candidate, '', new Map())
  const changes: { path: string; kind: string; old: Value | null; new: Value | null; secret: boolean }[] = []
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const a = before.get(path)
    const b = after.get(path)
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    const secret = SECRET.test(path)
    changes.push({
      path,
      kind: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed',
      old: secret ? null : (a ?? null),
      new: secret ? null : (b ?? null),
      secret,
    })
  }
  const restarts = ORDER.filter((s) => changes.some((c) => restartsFor(c.path).includes(s)))
  const busy = interrupted(restarts).filter((m) => onAir(now).includes(m))
  return { valid: true, current: 'valid', changes, more: 0, busy, restarts }
}

/** The longest the demo waits for its scenario's call to end. */
export const DEMO_IDLE_BOUND_MS = 60_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The answer to a config request, or `undefined` for any other path. */
export async function demoConfigResponse(
  method: string,
  url: URL,
  body: string | undefined,
  now = Date.now,
  signal?: AbortSignal,
): Promise<Response | undefined> {
  const m = method.toUpperCase()
  const path = url.pathname
  if (!path.startsWith('/api/v1/config') || path === '/api/v1/config/status') return undefined
  if (m === 'GET' && path === '/api/v1/config') {
    return new Response(shown(saved), { headers: { 'Content-Type': 'application/toml; charset=utf-8' } })
  }
  if (m === 'GET' && path === '/api/v1/config/schema') return json(schema)
  if (m !== 'POST' && m !== 'PUT') return undefined
  let doc: Doc
  try {
    doc = restore(parseToml(body ?? ''))
  } catch (err) {
    return json({ valid: false, errors: [{ path: '', kind: 'syntax', message: String(err) }], more: 0 }, 422)
  }
  const errors = demoCheck(doc)
  if (errors.length) return json({ valid: false, errors, more: 0 }, 422)
  if (path === '/api/v1/config/validate') return json({ valid: true, errors: [], warnings: [] })
  if (path === '/api/v1/config/preview') return json(demoPreview(doc, now()))
  if (m === 'PUT' && path === '/api/v1/config') {
    const p = demoPreview(doc, now())
    let waited = false
    if (url.searchParams.get('when') === 'idle') {
      for (let waitedMs = 0; demoPreview(doc, now()).busy.length > 0; waitedMs += 500) {
        if (waitedMs >= DEMO_IDLE_BOUND_MS) {
          return json({ applied: false, error: 'A call is still in progress, so nothing was changed.', busy: p.busy }, 409)
        }
        waited = true
        await sleep(500)
        // The page stopped waiting (or applies now instead): nothing changes.
        if (signal?.aborted) throw new DOMException('The wait was stopped.', 'AbortError')
      }
    }
    saved = doc
    return json({
      applied: true,
      report: { config_changed: p.changes.length > 0, changed: [], restarted: p.restarts, restart_errors: [] },
      ...(url.searchParams.has('when') && { waited }),
    })
  }
  return undefined
}
