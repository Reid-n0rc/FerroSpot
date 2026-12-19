// Public demo (decision 21): replace the network transport so the unchanged
// app runs without a FerroSpot server. Only `/api/v1/*` requests and the
// status stream are faked; nothing leaves the browser. Loaded by `main.tsx`
// in `vite build --mode demo` only, so normal builds don't contain it.
import type { ConfigStatus, Health } from '../api.ts'
import { STREAM_URL } from '../feed.ts'
import type { Snapshot } from '../feed.ts'
import { snapshotAt } from './scenario.ts'

/** Present in the demo bundle only; CI checks normal builds don't contain it. */
export const DEMO_MARKER = 'ferrospot-demo-build'

const REPO_URL = 'https://github.com/gx1400/FerroSpot'
const TICK_MS = 1000
/** The server's heartbeat interval (`HEARTBEAT_INTERVAL` in app.rs, #187). */
export const HEARTBEAT_MS = 5000

/** Hidden demo control (#187): with `?demo-stall` in the URL, the simulated
 * hotspot stops sending anything a few seconds after the page loads, as a
 * hung server would, so the Live pill's Stale and Offline states can be
 * seen. Set by `installDemo`; `Infinity` means never. */
export const STALL_AFTER_MS = 4000
let stallAt = Infinity

/** Stall the demo stream at `at` (ms since the epoch), or never. */
export function setDemoStall(at: number): void {
  stallAt = at
}

/** Sign-in in the demo (#10): signed in from the start. `?demo-viewer`
 * opens as an anonymous viewer (decision 53), `?demo-login` on the sign-in
 * page with the anonymous view off, and `?demo-setup` on the first-run admin
 * page; any user name, password and setup code work there. */
export type DemoAuth = 'signed-in' | 'signed-out' | 'setup'
let demoAuth: DemoAuth = 'signed-in'
/** `[auth] anonymous_view`: on, as on a new hotspot; Settings → Security
 * changes it. */
let demoAnonymous = true

export function setDemoAuth(state: DemoAuth, anonymousView = true): void {
  demoAuth = state
  demoAnonymous = anonymousView
}

function demoSession(): Response {
  if (demoAuth === 'signed-in') {
    return json({
      authenticated: true,
      user: { username: 'demo', role: 'admin' },
      csrf_token: 'demo',
    })
  }
  const setup = demoAuth === 'setup'
  return json({ authenticated: false, setup_required: setup, anonymous_view: demoAnonymous && !setup })
}

/** First start (#109): `?demo-fresh` opens as a hotspot without a config
 * file, so the dashboard's first-start card shows. */
let demoFresh = false

export function setDemoFresh(on: boolean): void {
  demoFresh = on
}

/** The status as the hotspot tells it: without device paths and master
 * addresses for a viewer, as the server does (`auth/viewer.rs`), and
 * without the config's station facts on first start. */
export function demoSnapshot(now: number): Snapshot {
  const scripted = snapshotAt(now)
  const { station: _station, ...unconfigured } = scripted
  const s: Snapshot = demoFresh ? unconfigured : scripted
  if (demoAuth === 'signed-in') return s
  const out: Snapshot = { ...s }
  if (s.modem) {
    const { port: _port, address: _address, ...modem } = s.modem
    out.modem = modem
  }
  if (s.station) {
    const { modem_port: _modemPort, dmr, ...station } = s.station
    out.station = {
      ...station,
      ...(dmr && { dmr: { ...dmr, networks: dmr.networks.map(({ address: _a, port: _p, ...n }) => n) } }),
    }
  }
  return out
}

const health: Health = { status: 'ok', version: 'demo' }
const configStatus: ConfigStatus = { present: true, valid: true }
const noConfig: ConfigStatus = { present: false, valid: false }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** The demo's build (#259): the pins of this checkout, as an image would say. */
const DEMO_COMMIT = '97ac45e6b2a1f0c3d4e5f60718293a4b5c6d7e8f'
export const demoAbout = {
  build: {
    version: '0.1.0',
    commit: DEMO_COMMIT,
    ref: 'main',
    built: '2026-12-19T18:00:00Z',
    image_tag: 'main',
    arch: 'arm64',
    upstream: [
      ['MMDVM-Host', 'MMDVMHost', '84afb18238186f0e2091f9e4556d020ec5e8fadd'],
      ['DMRGateway', 'DMRGateway', '45135141068e2f3581806c5c1600237841daa93e'],
      ['YSFGateway', 'YSFClients', '27c62771328af0283a54346c113bfee9936944a4'],
      ['MMDVM-Display', 'MMDVM-Display', '478ba9110fbdf4b8dd2598de4b4a0b5c6e61e9f2'],
    ].map(([name, repo, commit]) => ({ name, repo: `https://github.com/g4klx/${repo}`, commit })),
  },
  updates: { check_daily: false, url: 'https://api.github.com/repos/gx1400/FerroSpot' },
}

/** The update check finds the demo's build current; the demo asks no one. */
export function demoCheck(now: number) {
  return {
    checked_at: Math.floor(now / 1000),
    automatic: false,
    status: 'up_to_date',
    branch: { name: 'main', commit: DEMO_COMMIT, newer: false, url: `${REPO_URL}/commit/${DEMO_COMMIT}` },
  }
}

/** Every service up for a day (the demo has no supervisor to read). */
const demoServices = {
  services: ['mosquitto', 'mmdvm-host', 'dmrgateway', 'ysfgateway'].map((name) => ({
    name,
    state: 'running',
    for_secs: 86_400,
  })),
}

/** The demo API: the read endpoints the UI uses, and harmless writes. */
export function demoResponse(method: string, path: string, now = Date.now(), body?: string): Response {
  const m = method.toUpperCase()
  if (m === 'GET') {
    switch (path) {
      case '/api/v1/health':
        return json(health)
      case '/api/v1/config/status':
        return json(demoFresh ? noConfig : configStatus)
      case '/api/v1/status':
        return json(demoSnapshot(now))
      case '/api/v1/services':
        return json(demoServices)
      case '/api/v1/auth/session':
        return demoSession()
      case '/api/v1/about':
        return json(demoAuth === 'signed-in' ? demoAbout : { build: demoAbout.build })
      case '/api/v1/auth/settings':
        return json({ anonymous_view: demoAnonymous })
    }
  }
  if (m === 'PUT' && path === '/api/v1/auth/settings') {
    // Kept in this tab only, like everything in the demo.
    try {
      demoAnonymous = (JSON.parse(body ?? '') as { anonymous_view?: unknown }).anonymous_view === true
    } catch {
      return json({ applied: false, error: 'Send {"anonymous_view": true} or false.' }, 422)
    }
    return json({ applied: true })
  }
  if (m === 'POST' && path === '/api/v1/about/check-update') {
    return json(demoCheck(now))
  }
  if (m === 'POST' && (path === '/api/v1/auth/login' || path === '/api/v1/auth/setup')) {
    demoAuth = 'signed-in'
    return demoSession()
  }
  if (m === 'POST' && path === '/api/v1/auth/logout') {
    demoAuth = 'signed-out'
    return new Response(null, { status: 204 })
  }
  if (m === 'POST' && path === '/api/v1/config/validate') {
    return json({ valid: true, errors: [] })
  }
  if (m === 'PUT' && path === '/api/v1/config') {
    return json({ error: 'This is a demo: nothing is saved.' }, 403)
  }
  return json({ error: 'Not available in the demo' }, 404)
}

/** EventSource for the status stream: a snapshot every second while it changes. */
export class DemoEventSource extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2
  readonly url: string
  readonly withCredentials = false
  readyState = 0
  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  private timer: ReturnType<typeof setInterval> | undefined
  private beat: ReturnType<typeof setInterval> | undefined
  private last = ''

  constructor(url: string | URL) {
    super()
    this.url = String(url)
    setTimeout(() => {
      if (this.readyState === 2) return
      this.readyState = 1
      this.dispatch(new Event('open'))
      this.tick()
      this.timer = setInterval(() => this.tick(), TICK_MS)
      this.beat = setInterval(() => this.heartbeat(), HEARTBEAT_MS)
    }, 150)
  }

  private dispatch(ev: Event) {
    this.dispatchEvent(ev)
    if (ev.type === 'open') this.onopen?.(ev)
    if (ev.type === 'error') this.onerror?.(ev)
  }

  private heartbeat() {
    if (Date.now() >= stallAt) return
    const data = JSON.stringify({
      interval_ms: HEARTBEAT_MS,
      server_ms: Date.now(),
      version: health.version,
    })
    this.dispatch(new MessageEvent('heartbeat', { data }))
  }

  private tick() {
    if (Date.now() >= stallAt) return
    const data = JSON.stringify(demoSnapshot(Date.now()))
    // The server only sends on change; so does the demo.
    if (data === this.last) return
    this.last = data
    this.dispatch(new MessageEvent('status', { data }))
  }

  close() {
    this.readyState = 2
    clearInterval(this.timer)
    clearInterval(this.beat)
  }
}

function showBanner() {
  const bar = document.createElement('div')
  bar.id = DEMO_MARKER
  bar.setAttribute('role', 'note')
  Object.assign(bar.style, {
    padding: '0.5rem 1rem',
    textAlign: 'center',
    background: 'var(--warn-bg)',
    color: 'var(--warn-fg)',
    borderBottom: '1px solid var(--border)',
    fontSize: '0.9rem',
  })
  const link = document.createElement('a')
  link.href = REPO_URL
  link.textContent = 'FerroSpot on GitHub'
  link.style.color = 'inherit'
  bar.append('Demo with simulated data: no radio, no server, nothing is saved. ', link)
  document.body.prepend(bar)
}

export function installDemo() {
  const params = new URLSearchParams(window.location.search)
  if (params.has('demo-stall')) setDemoStall(Date.now() + STALL_AFTER_MS)
  if (params.has('demo-viewer')) setDemoAuth('signed-out')
  if (params.has('demo-login')) setDemoAuth('signed-out', false)
  if (params.has('demo-setup')) setDemoAuth('setup')
  if (params.has('demo-fresh')) setDemoFresh(true)
  const realFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null
    const url = new URL(req ? req.url : String(input), window.location.href)
    if (url.origin === window.location.origin && url.pathname.startsWith('/api/')) {
      const method = init?.method ?? req?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? init.body : undefined
      return Promise.resolve(demoResponse(method, url.pathname, Date.now(), body))
    }
    return realFetch(input, init)
  }

  const RealEventSource = window.EventSource
  window.EventSource = new Proxy(RealEventSource, {
    construct(target, args: [string | URL, EventSourceInit?]) {
      const url = new URL(String(args[0]), window.location.href)
      if (url.origin === window.location.origin && url.pathname === STREAM_URL) {
        return new DemoEventSource(url) as unknown as EventSource
      }
      return new target(...args)
    },
  })

  // The app shell sets the title on every navigation (App.tsx), after this
  // runs, so mark it again whenever it changes.
  markTitle()
  new MutationObserver(markTitle).observe(document.head, {
    subtree: true,
    childList: true,
    characterData: true,
  })
  showBanner()
}

const TITLE_SUFFIX = ' (demo)'

/** Ends the tab title with "(demo)", once. */
export function markTitle(): void {
  if (!document.title.endsWith(TITLE_SUFFIX)) {
    document.title = `${document.title}${TITLE_SUFFIX}`
  }
}
