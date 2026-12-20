// Settings → GPS's connection test (#284): `POST /api/v1/gps/test`, signed
// in only (auth/policy.rs). The settings themselves are `[gps]` in the
// config, edited like every other page (settings/pages.ts).
import { SIGNED_OUT_MESSAGE } from '../api.ts'
import { asDiagnostic, describeDiagnostic } from '../configErrors.ts'
import { requestFailed } from '../httpError.ts'
import { t } from '../i18n/index.ts'
import { CSRF_HEADER, csrfToken, sessionEnded } from '../auth/session.ts'
import { reportContact } from '../contact.ts'
import { withBase } from '../base.ts'

export const GPS_TEST_PATH = '/api/v1/gps/test'

/** What the connection test found. */
export interface GpsProbe {
  ok: boolean
  message?: string
  release?: string
  devices: string[]
  fix?: 'none' | '2d' | '3d'
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function decodeProbe(v: unknown): GpsProbe {
  if (!isObj(v)) throw new TypeError('gps test: expected an object')
  const out: GpsProbe = { ok: v.ok === true, devices: [] }
  if (typeof v.message === 'string') out.message = v.message
  if (typeof v.error === 'string' && out.message === undefined) out.message = v.error
  if (typeof v.release === 'string') out.release = v.release
  if (Array.isArray(v.devices)) out.devices = v.devices.filter((d): d is string => typeof d === 'string')
  if (v.fix === 'none' || v.fix === '2d' || v.fix === '3d') out.fix = v.fix
  return out
}

/** Try the host and port as entered, without saving them. Resolves to what
 * the test found, or an error message. */
export async function testGps(host: string, port: number, device: string): Promise<GpsProbe | string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
  const csrf = csrfToken()
  if (csrf) headers[CSRF_HEADER] = csrf
  let res: Response
  try {
    res = await fetch(withBase(GPS_TEST_PATH), { method: 'POST', headers, body: JSON.stringify({ host, port, device }) })
  } catch {
    reportContact(false)
    return 'The hotspot did not answer. Check it is powered and on the network.'
  }
  reportContact(true)
  if (res.status === 401) {
    sessionEnded()
    return SIGNED_OUT_MESSAGE
  }
  let data: unknown
  try {
    data = await res.json()
  } catch {
    data = undefined
  }
  if (!res.ok) {
    const d = isObj(data) ? data : {}
    // A refused field (422) reads as the config pages word it.
    const first = Array.isArray(d.errors) ? asDiagnostic(d.errors[0]) : undefined
    if (first) return t('request.reason', { reason: describeDiagnostic(first), step: 'fix' })
    return requestFailed(GPS_TEST_PATH, res.status, { reply: data, logs: true })
  }
  try {
    return decodeProbe(data)
  } catch {
    return t('settings.api.unreadable')
  }
}
