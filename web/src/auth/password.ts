// Changing your own password (#701, docs/auth.md): the rules a new password
// must meet, checked here before sending as the server checks them
// (`check_new_password`), and `POST /api/v1/auth/password`.
import { reopenStream } from '../connection.ts'
import { reportContact } from '../contact.ts'
import { withBase } from '../base.ts'
import { requestFailed, serverReason } from '../httpError.ts'
import { CSRF_HEADER, freshCsrfToken, MIN_PASSWORD_CHARS, refreshSession, sessionEnded } from './session.ts'

export const PASSWORD_PATH = '/api/v1/auth/password'

/** Longest password the server takes, in UTF-8 bytes (`MAX_PASSWORD_BYTES`). */
export const MAX_PASSWORD_BYTES = 256

export type RuleBreak = 'short' | 'long' | 'control'

/** The first rule `password` breaks, in the server's order, if any. */
export function ruleBreak(password: string): RuleBreak | undefined {
  if ([...password].length < MIN_PASSWORD_CHARS) return 'short'
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return 'long'
  // Rust's `char::is_control`: the Cc category.
  if (/\p{Cc}/u.test(password)) return 'control'
  return undefined
}

export type ChangeResult =
  | { kind: 'changed' }
  /** The current password is wrong; still signed in. */
  | { kind: 'wrong' }
  /** The server refused the new password, in its words. */
  | { kind: 'rule'; text: string }
  /** Too many wrong passwords: try again at `until` (ms since the epoch). */
  | { kind: 'limited'; until: number }
  | { kind: 'busy' }
  /** The session ended: the app shows the sign-in card. */
  | { kind: 'ended' }
  /** No answer (`text` undefined) or any other failure. */
  | { kind: 'failed'; text?: string }

async function readReply(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    return undefined
  }
}

/** Change the signed-in account's password. On success every other session
 * has ended, and this browser has a new one with its CSRF token. */
export async function changePassword(current: string, next: string, now = Date.now): Promise<ChangeResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
  const csrf = await freshCsrfToken()
  if (csrf) headers[CSRF_HEADER] = csrf
  let res: Response
  try {
    res = await fetch(withBase(PASSWORD_PATH), {
      method: 'POST',
      headers,
      body: JSON.stringify({ current_password: current, new_password: next }),
    })
  } catch {
    reportContact(false)
    return { kind: 'failed' }
  }
  reportContact(true)
  if (res.ok) {
    await refreshSession()
    reopenStream()
    return { kind: 'changed' }
  }
  // A 401 is an ended session; a wrong password is a flagged 403, apart
  // from the CSRF check's (docs/auth.md).
  if (res.status === 401) {
    sessionEnded()
    return { kind: 'ended' }
  }
  const reply = await readReply(res)
  if (res.status === 403 && (reply as { wrong_password?: unknown } | undefined)?.wrong_password === true) {
    return { kind: 'wrong' }
  }
  const failed = () => requestFailed(PASSWORD_PATH, res.status, { reply, logs: true })
  if (res.status === 422) return { kind: 'rule', text: serverReason(reply) ?? failed() }
  if (res.status === 429) {
    const wait = Number(res.headers.get('Retry-After'))
    return { kind: 'limited', until: now() + (Number.isFinite(wait) && wait > 0 ? wait : 60) * 1000 }
  }
  if (res.status === 503) return { kind: 'busy' }
  return { kind: 'failed', text: failed() }
}
