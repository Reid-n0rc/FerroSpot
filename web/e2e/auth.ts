// Sign-in for the suite (#10). scripts/ux-test.sh reads each instance's setup
// code from its container log and passes it, with a random password, in the
// environment; global-setup.ts creates the admin accounts with them.
import { readFileSync } from 'node:fs'

/** Browser state with every instance's session cookie (playwright.config.ts). */
export const AUTH_STATE = 'e2e/.auth/state.json'
/** Each instance's session ID and CSRF token, by URL, for API requests. */
export const SESSIONS = 'e2e/.auth/sessions.json'

export type Sessions = Record<string, { id: string; csrf: string }>

/** The admin password of every instance in this run. */
export const PASSWORD = process.env.FSP_UX_PASSWORD || 'local test password'

/** The setup code `ux-test.sh` read from instance `name`'s log. */
export function setupCode(name: string): string {
  const code = process.env[`FSP_UX_${name.toUpperCase()}_CODE`]
  if (!code) throw new Error(`no setup code for ${name}: run the suite with scripts/ux-test.sh`)
  return code
}

/** Headers that make an API request part of `url`'s session: the cookie and
 * the CSRF token (needed for every change). */
export function authHeaders(url: string): Record<string, string> {
  const s = (JSON.parse(readFileSync(SESSIONS, 'utf8')) as Sessions)[url]
  if (!s) throw new Error(`no session for ${url}`)
  return { Cookie: `fsp_session=${s.id}`, 'X-CSRF-Token': s.csrf }
}
