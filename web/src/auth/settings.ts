// Settings → Security (decision 53): whether the dashboard shows without
// signing in. `GET`/`PUT /api/v1/auth/settings`, signed in only.
import { getJson, SIGNED_OUT_MESSAGE } from '../api.ts'
import { reportContact } from '../contact.ts'
import { bool, object } from '../decode.ts'
import { CSRF_HEADER, csrfToken, sessionEnded } from './session.ts'
import { withBase } from '../base.ts'

export const SECURITY_PATH = '/api/v1/auth/settings'

export interface SecuritySettings {
  /** Anyone may look at the dashboard, read-only, without signing in. */
  anonymous_view: boolean
}

const decoder = object<SecuritySettings>({ anonymous_view: bool })
export const decodeSecurity = (v: unknown): SecuritySettings => decoder(v, 'security settings')

export const getSecurity = (signal?: AbortSignal) => getJson(SECURITY_PATH, decodeSecurity, signal)

/** Save the setting. Resolves to an error message, or `undefined` once the
 * hotspot has applied it. */
export async function saveSecurity(settings: SecuritySettings): Promise<string | undefined> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
  const csrf = csrfToken()
  if (csrf) headers[CSRF_HEADER] = csrf
  let res: Response
  try {
    res = await fetch(withBase(SECURITY_PATH), { method: 'PUT', headers, body: JSON.stringify(settings) })
  } catch {
    reportContact(false)
    return 'The hotspot did not answer. Check it is powered and on the network.'
  }
  reportContact(true)
  if (res.status === 401) {
    sessionEnded()
    return SIGNED_OUT_MESSAGE
  }
  if (res.ok) return undefined
  let error: unknown
  try {
    error = ((await res.json()) as { error?: unknown }).error
  } catch {
    // No readable reason: the status says enough.
  }
  return typeof error === 'string' ? error : `The hotspot could not save it (HTTP ${res.status}).`
}
