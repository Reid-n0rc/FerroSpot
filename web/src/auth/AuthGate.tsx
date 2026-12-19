// The app shows once someone is signed in (#10), or read-only to anyone while
// the anonymous view is on (decision 51, #228): then the pages behind sign-in
// (settings, system) send a viewer to `/login?next=<page>` and back. Without
// either: the sign-in page, or on first run the page that creates the admin
// account with the setup code from the container log. The rest of first-run
// setup is #127.
import {
  useEffect,
  useId,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react'
import BrandLockup from '../BrandLockup.tsx'
import Icon from '../icons.tsx'
import Link from '../Link.tsx'
import { replace, usePathname, useSearch } from '../location.ts'
import { matchRoute, normalisePath } from '../routes.ts'
import {
  checkSession,
  createAdmin,
  LOGIN_PATH,
  loginUrl,
  MIN_PASSWORD_CHARS,
  nextPath,
  signIn,
  useAuth,
} from './session.ts'
import './auth.css'

/** localStorage key: set while this browser was last signed out, so the
 * next load waits for the session check instead of showing the app. */
export const SIGNED_OUT_HINT = 'ferrospot-signed-out'

function readHint(): boolean {
  try {
    return window.localStorage.getItem(SIGNED_OUT_HINT) === '1'
  } catch {
    return false
  }
}

function writeHint(signedOut: boolean) {
  try {
    if (signedOut) window.localStorage.setItem(SIGNED_OUT_HINT, '1')
    else window.localStorage.removeItem(SIGNED_OUT_HINT)
  } catch {
    // Storage blocked: every load just waits for the check.
  }
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const path = normalisePath(usePathname())
  const search = useSearch()
  const onLogin = path === LOGIN_PATH
  // A page a viewer may not see: where it sends them.
  const gated = auth.status === 'viewer' && !onLogin && matchRoute(path)?.signIn === true
  // Read once: whether this browser was signed out when it last looked.
  const [wasSignedOut] = useState(readHint)
  useEffect(() => {
    void checkSession()
  }, [])
  useEffect(() => {
    if (auth.status === 'signed-in' || auth.status === 'viewer') writeHint(false)
    else if (auth.status === 'signed-out' || auth.status === 'setup') writeHint(true)
  }, [auth.status])
  useEffect(() => {
    // Signed in on the sign-in page: back to where they came from.
    if (auth.status === 'signed-in' && onLogin) replace(nextPath(search))
    // A viewer on a page behind sign-in: to the sign-in page, and back after.
    else if (gated) replace(loginUrl(path + search + window.location.hash))
  }, [auth.status, onLogin, gated, path, search])
  switch (auth.status) {
    case 'signed-in':
      return onLogin ? null : <>{children}</>
    case 'viewer':
      return onLogin || gated ? <SignInPage viewer /> : <>{children}</>
    case 'checking':
      // Most loads are signed in: show the app at once instead of waiting a
      // round trip for the session check (first paint on a slow phone link,
      // NFR-11). If the check says otherwise, the sign-in page replaces it;
      // the app's requests meanwhile get 401 and change nothing.
      return wasSignedOut || onLogin ? (
        <p className="auth-wait" role="status">
          Loading…
        </p>
      ) : (
        <>{children}</>
      )
    case 'setup':
      return <SetupPage />
    case 'signed-out':
      return <SignInPage expired={auth.expired} />
    case 'unreachable':
      return (
        <AuthCard title="Can't reach the hotspot">
          <p className="detail">
            The page loaded, but the hotspot did not answer. Check it is powered and on the
            network.
          </p>
          <button type="button" className="button primary" onClick={() => void checkSession()}>
            Try again
          </button>
        </AuthCard>
      )
  }
}

function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · FerroSpot`
  }, [title])
  return (
    <main className="auth-page" id="main">
      <div className="auth-column">
        {/* The large mark (#259): the tagline lockup, stacked on phones. */}
        <BrandLockup stack priority className="auth-lockup" />
        <section className="auth-card" aria-labelledby="auth-title">
          <h1 id="auth-title">{title}</h1>
          {children}
        </section>
      </div>
    </main>
  )
}

function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      {hint && (
        <span id={`${id}-hint`} className="detail">
          {hint}
        </span>
      )}
    </div>
  )
}

/** Run `action` on submit: busy while it runs, its message shown after. */
function useSubmit(action: () => Promise<string | undefined> | string | undefined) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(undefined)
    const message = await action()
    // On success the gate swaps this page for the app.
    setError(message)
    setBusy(false)
  }
  return { busy, error, onSubmit }
}

function ErrorText({ error }: { error?: string }) {
  return (
    <p className="auth-error" role="alert">
      {error}
    </p>
  )
}

/** `viewer`: the anonymous view is on, so the dashboard is one click away. */
export function SignInPage({ expired, viewer }: { expired?: boolean; viewer?: boolean }) {
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const { busy, error, onSubmit } = useSubmit(() => signIn(username.trim(), password))
  return (
    <AuthCard title="Sign in">
      {expired && (
        <p className="auth-note" role="status">
          Your session ended. Sign in again to carry on.
        </p>
      )}

      <form className="auth-form" onSubmit={(e) => void onSubmit(e)}>
        <Field
          label="User name"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <ErrorText error={error} />
        <button type="submit" className="button primary" disabled={busy}>
          <Icon name="lock" />
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <details className="auth-help">
        <summary>Forgot the password?</summary>
        <p className="detail">
          Stop the container, delete <code>/data/secrets/accounts.json</code> in its data volume
          and start it again: the hotspot prints a new setup code to its log and asks for a new
          admin account. Your settings stay as they are.
        </p>
      </details>
      {viewer && (
        <p className="auth-back">
          <Link to="/">
            <Icon name="left" />
            Back to the dashboard
          </Link>
        </p>
      )}
    </AuthCard>
  )
}

export function SetupPage() {
  const [code, setCode] = useState('')
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const { busy, error, onSubmit } = useSubmit(() => {
    if ([...password].length < MIN_PASSWORD_CHARS) {
      return `The password must be at least ${MIN_PASSWORD_CHARS} characters long.`
    }
    if (password !== confirm) return 'The two passwords are not the same.'
    return createAdmin(code.trim(), username.trim(), password)
  })
  return (
    <AuthCard title="Create the admin account">
      <p className="detail">
        Welcome to FerroSpot. To prove this hotspot is yours, enter the setup code it printed to its
        log, then choose the password you will sign in with. There is no default password.
      </p>
      <details className="auth-help" open>
        <summary>Where is the setup code?</summary>
        <p className="detail">
          On the computer that runs FerroSpot, show the container log, for example with{' '}
          <code>podman logs ferrospot</code> or <code>docker logs ferrospot</code>, and look for
          the newest line <code>Setup code: XXXX-XXXX</code>. A code is valid for 30 minutes; a
          new one appears after that, after 5 wrong tries and at every restart.
        </p>
      </details>
      <form className="auth-form" onSubmit={(e) => void onSubmit(e)}>
        <Field
          label="Setup code"
          name="setup-code"
          className="mono"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="XXXX-XXXX"
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Field
          label="User name"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          hint="Letters, digits, dots, dashes and underscores."
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="Password"
          name="new-password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_CHARS} characters. A password manager helps.`}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Field
          label="Password again"
          name="confirm-password"
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <ErrorText error={error} />
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? 'Creating…' : 'Create account and sign in'}
        </button>
      </form>
    </AuthCard>
  )
}
