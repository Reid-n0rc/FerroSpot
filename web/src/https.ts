// HTTPS settings and status (#100): API calls, runtime validation of the
// status JSON, display mapping and the settings form model. Pure functions,
// unit-tested in https.test.ts; the panel itself is in HttpsPanel.tsx.
import type { Load, Status } from './status.ts'

export type HttpsMode = 'off' | 'self_signed' | 'files' | 'acme'
export type Challenge = 'http-01' | 'dns-01'
export type TsigAlgorithm = 'hmac-sha256' | 'hmac-sha512'

export interface DnsSettings {
  provider: 'rfc2136'
  server: string
  port: number
  zone: string
  tsig_key_name: string
  tsig_algorithm: TsigAlgorithm
  propagation_secs: number
}

export interface AcmeSettings {
  domains: string[]
  contact_email?: string | null
  directory_url: string
  ca_file?: string | null
  accept_terms: boolean
  challenge: Challenge
  http01_port: number
  renew_days_before: number
  dns?: DnsSettings | null
}

/** `[web.https]` in ferrospot.toml. No secrets live here. */
export interface HttpsSettings {
  mode: HttpsMode
  port: number
  redirect_http: boolean
  extra_names: string[]
  cert_file?: string | null
  key_file?: string | null
  acme?: AcmeSettings | null
}

export interface CertInfo {
  names: string[]
  not_before: number
  not_after: number
  fingerprint_sha256: string
  issuer: string
  self_signed: boolean
}

export interface Problem {
  message: string
  next_step: string
}

export interface HttpsStatus {
  mode: HttpsMode
  state: 'off' | 'starting' | 'serving' | 'error'
  port: number | null
  redirect_http: boolean
  overridden_by_env: string[]
  certificate: CertInfo | null
  next_renewal: number | null
  last_error: Problem | null
  last_error_at: number | null
  activity: string | null
  dns_secret_set: boolean
  challenge_port: number | null
  saved: HttpsSettings | null
}

export const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory'

const MODES: readonly HttpsMode[] = ['off', 'self_signed', 'files', 'acme']
const STATES: readonly HttpsStatus['state'][] = ['off', 'starting', 'serving', 'error']

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

function problem(v: unknown): Problem | null {
  if (!isObj(v)) return null
  const message = str(v.message)
  return message === null ? null : { message, next_step: str(v.next_step) ?? '' }
}

function cert(v: unknown): CertInfo | null {
  if (!isObj(v)) return null
  const notBefore = num(v.not_before)
  const notAfter = num(v.not_after)
  const fingerprint = str(v.fingerprint_sha256)
  if (notBefore === null || notAfter === null || fingerprint === null) return null
  return {
    names: strs(v.names),
    not_before: notBefore,
    not_after: notAfter,
    fingerprint_sha256: fingerprint,
    issuer: str(v.issuer) ?? '',
    self_signed: v.self_signed === true,
  }
}

/** Check `GET /api/v1/https` at runtime: a malformed reply must never
 * white-screen the dashboard. Settings are passed through (the server
 * validated them) but must at least be an object with a known mode. */
export function parseHttpsStatus(v: unknown): HttpsStatus {
  if (!isObj(v)) throw new Error('HTTPS status: not an object')
  const mode = MODES.find((m) => m === v.mode)
  const state = STATES.find((s) => s === v.state)
  if (!mode || !state) throw new Error('HTTPS status: unknown mode or state')
  const saved =
    isObj(v.saved) && MODES.some((m) => m === (v.saved as Obj).mode)
      ? (v.saved as unknown as HttpsSettings)
      : null
  return {
    mode,
    state,
    port: num(v.port),
    redirect_http: v.redirect_http === true,
    overridden_by_env: strs(v.overridden_by_env),
    certificate: cert(v.certificate),
    next_renewal: num(v.next_renewal),
    last_error: problem(v.last_error),
    last_error_at: num(v.last_error_at),
    activity: str(v.activity),
    dns_secret_set: v.dns_secret_set === true,
    challenge_port: num(v.challenge_port),
    saved,
  }
}

// --- API ------------------------------------------------------------------

export async function getHttps(signal?: AbortSignal): Promise<HttpsStatus> {
  const res = await fetch('/api/v1/https', { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`/api/v1/https: HTTP ${res.status}`)
  return parseHttpsStatus(await res.json())
}

/** What a save or secret change came back with, in words for the form. */
export type SaveResult = { ok: true } | { ok: false; message: string; fields: FieldErrors }
/** Validation messages by settings path, e.g. `web.https.acme.domains`. */
export type FieldErrors = Record<string, string>

async function errorOf(res: Response): Promise<SaveResult> {
  let body: unknown
  try {
    body = await res.json()
  } catch {
    body = undefined
  }
  const fields: FieldErrors = {}
  if (isObj(body) && Array.isArray(body.errors)) {
    for (const e of body.errors) {
      if (isObj(e) && typeof e.message === 'string') {
        // A hint that only restates the message ("Change …") adds nothing
        // under the field; a specific one says how to fix it.
        const hint = str(e.hint)
        const text = hint && !hint.startsWith('Change ') ? `${e.message}. ${hint}` : e.message
        fields[str(e.path) ?? ''] ??= text
      }
    }
  }
  const message =
    (isObj(body) && str(body.error)) ||
    (Object.keys(fields).length > 0
      ? 'Some settings need fixing: see the marked fields.'
      : `The station didn't accept this (HTTP ${res.status}).`)
  return { ok: false, message, fields }
}

async function send(method: string, path: string, body?: unknown): Promise<SaveResult> {
  try {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return res.ok ? { ok: true } : await errorOf(res)
  } catch (e) {
    return {
      ok: false,
      message: `The station can't be reached: ${e instanceof Error ? e.message : String(e)}`,
      fields: {},
    }
  }
}

export const saveHttpsSettings = (s: HttpsSettings) => send('PUT', '/api/v1/https/settings', s)
export const retryHttps = () => send('POST', '/api/v1/https/retry')
export const saveDnsSecret = (secret: string) => send('PUT', '/api/v1/https/dns-secret', { secret })
export const removeDnsSecret = () => send('DELETE', '/api/v1/https/dns-secret')

// --- Display --------------------------------------------------------------

const DAY_S = 86_400

/** `17 Mar 2027`. Local date: the time of day doesn't matter here. */
export function day(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/** `in 3 days`, `tomorrow`, `today`, `2 days ago`. */
export function inDays(unixSeconds: number, nowMs: number): string {
  const d = Math.floor((unixSeconds - nowMs / 1000) / DAY_S)
  if (d > 1) return `in ${d} days`
  if (d === 1) return 'tomorrow'
  if (d === 0) return 'today'
  if (d === -1) return 'yesterday'
  return `${-d} days ago`
}

export const MODE_LABEL: Record<HttpsMode, string> = {
  off: 'Off',
  self_signed: 'Self-signed certificate',
  files: 'My own certificate files',
  acme: "Let's Encrypt (ACME)",
}

/** The one-line HTTPS row in the System card. */
export function httpsStatus(load: Load<HttpsStatus>, nowMs: number): Status {
  switch (load.state) {
    case 'loading':
      return { tone: 'pending', text: 'Checking' }
    case 'error':
      return { tone: 'error', text: 'Unavailable', detail: load.message }
    case 'ok':
      break
  }
  const s = load.data
  const c = s.certificate
  switch (s.state) {
    case 'off':
      return { tone: 'ok', text: 'Off', detail: 'Plain HTTP only' }
    case 'starting':
      return { tone: 'pending', text: 'Starting', detail: s.activity ?? undefined }
    case 'error':
      return { tone: 'error', text: 'Not running', detail: s.last_error?.message }
    case 'serving':
      break
  }
  const where = s.port === null ? 'On' : `On, port ${s.port}`
  if (c && c.not_after * 1000 <= nowMs) {
    return { tone: 'error', text: where, detail: `Certificate expired ${day(c.not_after)}` }
  }
  if (s.last_error) {
    return { tone: 'warn', text: where, detail: s.last_error.message }
  }
  if (c && c.not_after - nowMs / 1000 < 14 * DAY_S) {
    return {
      tone: 'warn',
      text: where,
      detail: `Certificate expires ${inDays(c.not_after, nowMs)}`,
    }
  }
  return {
    tone: 'ok',
    text: where,
    detail: c ? `Certificate valid until ${day(c.not_after)}` : undefined,
  }
}

/** The address to open, if HTTPS is serving. */
export function httpsUrl(s: HttpsStatus, host: string): string | null {
  if (s.state !== 'serving' || s.port === null) return null
  const name = host.replace(/:\d+$/, '')
  return s.port === 443 ? `https://${name}/` : `https://${name}:${s.port}/`
}

// --- Settings form --------------------------------------------------------

/** The form's fields, as the user types them (lists as text). */
export interface Form {
  mode: HttpsMode
  port: string
  redirect_http: boolean
  extra_names: string
  cert_file: string
  key_file: string
  domains: string
  contact_email: string
  accept_terms: boolean
  challenge: Challenge
  http01_port: string
  directory_url: string
  ca_file: string
  renew_days_before: string
  dns_server: string
  dns_port: string
  dns_zone: string
  tsig_key_name: string
  tsig_algorithm: TsigAlgorithm
  propagation_secs: string
}

const list = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter((x) => x !== '')

export function toForm(s: HttpsSettings | null): Form {
  const a = s?.acme
  const d = a?.dns
  return {
    mode: s?.mode ?? 'off',
    port: String(s?.port ?? 8443),
    redirect_http: s?.redirect_http ?? false,
    extra_names: (s?.extra_names ?? []).join(', '),
    cert_file: s?.cert_file ?? '',
    key_file: s?.key_file ?? '',
    domains: (a?.domains ?? []).join(', '),
    contact_email: a?.contact_email ?? '',
    accept_terms: a?.accept_terms ?? false,
    // New setups start with DNS-01: it needs no open port.
    challenge: a?.challenge ?? 'dns-01',
    http01_port: String(a?.http01_port ?? 8081),
    directory_url: a?.directory_url ?? LETS_ENCRYPT,
    ca_file: a?.ca_file ?? '',
    renew_days_before: String(a?.renew_days_before ?? 30),
    dns_server: d?.server ?? '',
    dns_port: String(d?.port ?? 53),
    dns_zone: d?.zone ?? '',
    tsig_key_name: d?.tsig_key_name ?? '',
    tsig_algorithm: d?.tsig_algorithm ?? 'hmac-sha256',
    propagation_secs: String(d?.propagation_secs ?? 30),
  }
}

/** A number field, or NaN so the server reports it (never silently 0). */
const int = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN)
const opt = (text: string) => (text.trim() === '' ? null : text.trim())

const hasAcme = (f: Form) =>
  f.mode === 'acme' || f.domains.trim() !== '' || f.contact_email.trim() !== '' || f.accept_terms
const hasDns = (f: Form) =>
  hasAcme(f) && (f.challenge === 'dns-01' || f.dns_server.trim() !== '' || f.dns_zone.trim() !== '')

/** Number fields that aren't whole numbers, by form field. Everything else
 * is checked by the server, which knows the rules. */
export function checkForm(f: Form): Partial<Record<keyof Form, string>> {
  const fields: (keyof Form)[] = ['port']
  if (hasAcme(f)) fields.push('http01_port', 'renew_days_before')
  if (hasDns(f)) fields.push('dns_port', 'propagation_secs')
  const out: Partial<Record<keyof Form, string>> = {}
  for (const k of fields) {
    if (Number.isNaN(int(String(f[k])))) out[k] = 'Enter a whole number.'
  }
  return out
}

/** Build the settings to save. Fields of other modes are kept, so switching
 * modes back and forth loses nothing. The server validates everything. */
export function fromForm(f: Form): HttpsSettings {
  return {
    mode: f.mode,
    port: int(f.port),
    redirect_http: f.redirect_http,
    extra_names: list(f.extra_names),
    cert_file: opt(f.cert_file),
    key_file: opt(f.key_file),
    acme: hasAcme(f)
      ? {
          domains: list(f.domains),
          contact_email: opt(f.contact_email),
          directory_url: f.directory_url.trim() || LETS_ENCRYPT,
          ca_file: opt(f.ca_file),
          accept_terms: f.accept_terms,
          challenge: f.challenge,
          http01_port: int(f.http01_port),
          renew_days_before: int(f.renew_days_before),
          dns: hasDns(f)
            ? {
                provider: 'rfc2136',
                server: f.dns_server.trim(),
                port: int(f.dns_port),
                zone: f.dns_zone.trim(),
                tsig_key_name: f.tsig_key_name.trim(),
                tsig_algorithm: f.tsig_algorithm,
                propagation_secs: int(f.propagation_secs),
              }
            : null,
        }
      : null,
  }
}

/** Which form field a server validation path belongs to. */
export function fieldOf(path: string): keyof Form | 'form' {
  const p = path.replace(/^web\.https\.?/, '').replace(/\[\d+\]$/, '')
  const map: Record<string, keyof Form> = {
    mode: 'mode',
    port: 'port',
    extra_names: 'extra_names',
    cert_file: 'cert_file',
    key_file: 'key_file',
    acme: 'domains',
    'acme.domains': 'domains',
    'acme.contact_email': 'contact_email',
    'acme.accept_terms': 'accept_terms',
    'acme.challenge': 'challenge',
    'acme.http01_port': 'http01_port',
    'acme.directory_url': 'directory_url',
    'acme.ca_file': 'ca_file',
    'acme.renew_days_before': 'renew_days_before',
    'acme.dns': 'dns_server',
    'acme.dns.server': 'dns_server',
    'acme.dns.port': 'dns_port',
    'acme.dns.zone': 'dns_zone',
    'acme.dns.tsig_key_name': 'tsig_key_name',
    'acme.dns.tsig_algorithm': 'tsig_algorithm',
    'acme.dns.propagation_secs': 'propagation_secs',
  }
  return map[p] ?? 'form'
}

/** Form fields fixed by an `FSP_HTTPS_*` variable (the UI can't change them). */
export function lockedFields(overridden: string[]): Set<keyof Form> {
  const by: Record<string, keyof Form> = {
    FSP_HTTPS_MODE: 'mode',
    FSP_HTTPS_PORT: 'port',
    FSP_HTTPS_REDIRECT_HTTP: 'redirect_http',
    FSP_HTTPS_CERT_FILE: 'cert_file',
    FSP_HTTPS_KEY_FILE: 'key_file',
  }
  return new Set(overridden.flatMap((k) => (by[k] ? [by[k]] : [])))
}
