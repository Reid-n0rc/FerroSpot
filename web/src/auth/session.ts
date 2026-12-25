// Who is signed in (#10, docs/auth.md). The server keeps the session in an
// HttpOnly cookie, which this code never sees; it only learns whether there
// is one, and the CSRF token to send with every change.
import { createStore, useStore } from '../store.ts'
import { withBase } from '../base.ts'
import { requestFailed } from '../httpError.ts'
import { t } from '../i18n/index.ts'

export interface User {
  username: string
  role: string
}

export type AuthState =
  /** Asking the server. */
  | { status: 'checking' }
  /** No admin account yet: first-run setup creates it (setup code). */
  | { status: 'setup' }
  /** `expired`: there was a session, and the server ended it. */
  | { status: 'signed-out'; expired?: boolean }
  /** Nobody signed in, looking at the read-only dashboard (`[auth]
   * anonymous_view`, decision 53): settings and changes need a sign-in. */
  | { status: 'viewer' }
  | { status: 'signed-in'; user: User; csrf: string }
  /** The session endpoint can't be reached or read. */
  | { status: 'unreachable' }

export const SESSION_URL = '/api/v1/auth/session'
export const CSRF_HEADER = 'X-CSRF-Token'

/** Shortest password the server accepts (`MIN_PASSWORD_CHARS`). */
export const MIN_PASSWORD_CHARS = 12

const store = createStore<AuthState>({ status: 'checking' })

const select = (s: AuthState) => s

/** The sign-in state, for React. */
export function useAuth(): AuthState {
  return useStore(store, select)
}

export function authState(): AuthState {
  return store.get()
}

/** Whether someone is signed in: change controls and the pages behind
 * sign-in show only then (decision 53), never for a viewer or while the
 * first session check runs. */
export function useSignedIn(): boolean {
  return useStore(store, (s) => s.status === 'signed-in')
}

/** The CSRF token of the current session, for requests that change something. */
export function csrfToken(): string | undefined {
  const s = store.get()
  return s.status === 'signed-in' ? s.csrf : undefined
}

interface SessionReply {
  authenticated?: unknown
  setup_required?: unknown
  anonymous_view?: unknown
  user?: { username?: unknown; role?: unknown }
  csrf_token?: unknown
  error?: unknown
}

/** The state a session reply describes; `undefined` if it isn't one. */
export function stateFrom(body: SessionReply): AuthState | undefined {
  if (body.authenticated === true) {
    const { user, csrf_token } = body
    if (typeof user?.username !== 'string' || typeof csrf_token !== 'string') return undefined
    return {
      status: 'signed-in',
      user: { username: user.username, role: typeof user.role === 'string' ? user.role : '' },
      csrf: csrf_token,
    }
  }
  if (body.authenticated === false) {
    if (body.setup_required === true) return { status: 'setup' }
    return body.anonymous_view === true ? { status: 'viewer' } : { status: 'signed-out' }
  }
  return undefined
}

async function readJson(res: Response): Promise<SessionReply> {
  try {
    return (await res.json()) as SessionReply
  } catch {
    return {}
  }
}

/** Ask the server who is signed in. */
export async function checkSession(): Promise<void> {
  try {
    const res = await fetch(withBase(SESSION_URL), { headers: { Accept: 'application/json' } })
    const next = res.ok ? stateFrom(await readJson(res)) : undefined
    store.set(next ?? { status: 'unreachable' })
  } catch {
    store.set({ status: 'unreachable' })
  }
}

let lastRecheck = 0
/** Least time between two [`recheckSession`] requests. */
export const RECHECK_MS = 5_000

/** Something failed in a way a lost session explains (the live stream
 * closed): ask again, at most every `RECHECK_MS`. Only a reply that says
 * "signed out" changes anything; an unreachable server is the connection
 * banner's business. */
export async function recheckSession(now = Date.now()): Promise<void> {
  const was = store.get().status
  if ((was !== 'signed-in' && was !== 'viewer') || now - lastRecheck < RECHECK_MS) return
  lastRecheck = now
  try {
    const res = await fetch(withBase(SESSION_URL), { headers: { Accept: 'application/json' } })
    if (!res.ok) return
    const next = stateFrom(await readJson(res))
    if (!next) return
    if (next.status === was) {
      // Still signed in, on a new session: the password was changed in
      // another tab of this browser (#701), so take that session's token.
      if (next.status === 'signed-in' && next.csrf !== csrfToken()) store.set(next)
      return
    }
    // A viewer who signed in in another tab.
    if (next.status === 'signed-in') store.set(next)
    else sessionEnded(next.status === 'setup')
  } catch {
    // Unreachable: the connection banner says so.
  }
}

/** A [`refreshSession`] got no usable answer: the stored token may be the
 * old session's. */
let tokenStale = false

/** The server gave this browser a new session (a password change, #701):
 * read its CSRF token, so the next change works without a reload. */
export async function refreshSession(): Promise<void> {
  try {
    const res = await fetch(withBase(SESSION_URL), { headers: { Accept: 'application/json' } })
    const next = res.ok ? stateFrom(await readJson(res)) : undefined
    tokenStale = !next
    if (next?.status === 'signed-in') store.set(next)
    else if (next) sessionEnded(next.status === 'setup')
  } catch {
    // Unreachable: the next change asks again first (freshCsrfToken).
    tokenStale = true
  }
}

/** The CSRF token for the next change, read again first when the last
 * [`refreshSession`] got no answer. */
export async function freshCsrfToken(): Promise<string | undefined> {
  if (tokenStale) await refreshSession()
  return csrfToken()
}

/** The server answered 401: the session is gone (expired, signed out in
 * another tab, or the hotspot restarted), or for a viewer the owner turned
 * the anonymous view off. */
export function sessionEnded(setup = false): void {
  const was = store.get().status
  if (was === 'viewer') {
    store.set(setup ? { status: 'setup' } : { status: 'signed-out' })
    return
  }
  if (was !== 'signed-in') return
  store.set(setup ? { status: 'setup' } : { status: 'signed-out', expired: true })
}

/** Messages for the replies that need words of our own. */
const MESSAGES: Record<number, string> = {
  429: 'Too many failed attempts. Wait a few minutes, then try again.',
}

/** POST `body` to an auth endpoint. Resolves to an error message, or
 * `undefined` when it worked and the state is now signed in. */
async function post(path: string, body: unknown): Promise<string | undefined> {
  let res: Response
  try {
    res = await fetch(withBase(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    return 'The hotspot did not answer. Check it is powered and on the network.'
  }
  const reply = await readJson(res)
  if (res.ok) {
    const next = stateFrom(reply)
    if (next?.status === 'signed-in') {
      store.set(next)
      return undefined
    }
    return 'The hotspot sent a reply this page could not read. Reload the page.'
  }
  if (res.status === 409) {
    // Setup done elsewhere, or not done yet: show the right form.
    store.set(reply.setup_required === true ? { status: 'setup' } : { status: 'signed-out' })
  }
  // A wrong password is the server's 401 for the sign-in form, not an ended
  // session; the rest are worded from the server's reason (httpError.ts).
  if (res.status === 401) return t('auth.signIn.wrong')
  return MESSAGES[res.status] ?? requestFailed(path, res.status, { reply })
}

/** Sign in. Resolves to an error message, or `undefined` on success. */
export function signIn(username: string, password: string): Promise<string | undefined> {
  return post('/api/v1/auth/login', { username, password })
}

/** First-run setup: create the admin with the setup code from the log. */
export function createAdmin(
  setupCode: string,
  username: string,
  password: string,
): Promise<string | undefined> {
  return post('/api/v1/auth/setup', { setup_code: setupCode, username, password })
}

/** Sign out: the server ends the session, then the sign-in page shows. */
export async function signOut(): Promise<void> {
  const headers: Record<string, string> = {}
  const csrf = csrfToken()
  if (csrf) headers[CSRF_HEADER] = csrf
  try {
    await fetch(withBase('/api/v1/auth/logout'), { method: 'POST', headers })
  } catch {
    // Unreachable: the cookie stays, but this page forgets the session.
  }
  store.set({ status: 'signed-out' })
  // With the anonymous view on, the dashboard stays, read-only (decision 53).
  try {
    const res = await fetch(withBase(SESSION_URL), { headers: { Accept: 'application/json' } })
    const next = res.ok ? stateFrom(await readJson(res)) : undefined
    if (next?.status === 'viewer' && store.get().status === 'signed-out') store.set(next)
  } catch {
    // Unreachable: the sign-in page it is.
  }
}

/** The sign-in page's path. A viewer who opens a page behind sign-in comes
 * here with `?next=<that page>` and goes back after signing in. */
export const LOGIN_PATH = '/login'

/** The sign-in page's URL for coming back to `to` (a path with its query). */
export function loginUrl(to: string): string {
  return to === '/' ? LOGIN_PATH : `${LOGIN_PATH}?next=${encodeURIComponent(to)}`
}

/** Where to go after signing in: the `next` of `search` if it is a path on
 * this site, else the dashboard. */
export function nextPath(search: string): string {
  const next = new URLSearchParams(search).get('next') ?? ''
  // Same origin only: `//host` and `/\host` would leave the site.
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/'
  if (next === LOGIN_PATH || next.startsWith(`${LOGIN_PATH}?`)) return '/'
  return next
}

/** Tests only: start over. */
export function resetAuth(state: AuthState = { status: 'checking' }): void {
  lastRecheck = 0
  tokenStale = false
  store.set(state)
}
