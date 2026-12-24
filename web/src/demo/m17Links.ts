// The demo M17 hotspot's link control (#704, `?demo-m17`): the `m17`
// provider of `GET /api/v1/links` and `POST /api/v1/links/m17`, answered in
// the tab as a hotspot answers them (`links/m17.rs`). A change is "saved" at
// once and the simulated m17-gateway restarts with it, reporting the new
// link a few seconds later. While the scenario has an M17 call on air the
// request is held until the call ends, as the hotspot holds it.
//
// `?demo-m17=failed` opens with the link refused by the reflector, and
// `?demo-m17=no-list` before the reflector list has downloaded.
import type { M17GatewayLink, Snapshot } from '../feed.ts'
import { M17_MODULE, M17_REFLECTOR, m17SnapshotAt } from './m17.ts'

/** How long the simulated m17-gateway takes to restart and link. */
export const DEMO_M17_RESTART_MS = 3000
/** How often a held request looks whether the call has ended. */
export const DEMO_M17_POLL_MS = 250
/** The longest a request is held for a call (the hotspot's is 10 minutes;
 * the scenario's calls are seconds long). */
export const DEMO_M17_HOLD_MS = 60_000

/** The demo's `M17Hosts.txt`. Nothing is ever sent to a reflector. */
export const DEMO_M17_REFLECTORS: readonly string[] = [M17_REFLECTOR, 'M17-M17', 'M17-XOR', 'M17-USA', 'M17-EUR']

export type DemoM17Variant = 'failed' | 'no-list'
let variant: DemoM17Variant | undefined

/** What `?demo-m17=<value>` asks for; any other value is the plain hotspot. */
export function setDemoM17Variant(value: string | null | undefined): void {
  variant = value === 'failed' || value === 'no-list' ? value : undefined
}

interface Change {
  /** What the config links to now; `null` once unlinked. */
  link: { reflector: string; module: string } | null
  /** When it was saved, and when the restarted m17-gateway reports it. */
  saved: number
  ready: number
}
let change: Change | undefined

/** Back to the scenario's own link (tests). */
export function resetDemoM17Links(): void {
  change = undefined
  variant = undefined
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z')

/** m17-gateway's link report after a change from the demo's controls: it
 * stops, starts with the new config, then the reflector accepts the link. */
function reported(c: Change, now: number): M17GatewayLink | undefined {
  if (c.link === null) {
    // Restarted with no reflector, it has no link to report.
    return now < c.ready ? { action: 'unlinked', reason: 'shutdown', since: iso(c.saved) } : undefined
  }
  return now < c.ready
    ? { action: 'linking', reason: 'startup', ...c.link, since: iso(c.saved) }
    : { action: 'linking', reason: 'established', ...c.link, since: iso(c.ready) }
}

/** The M17 scenario's snapshot with the link as the demo's controls set it. */
export function withDemoM17Link(s: Snapshot, now: number): Snapshot {
  if (change) {
    const { m17_gateway: _old, ...rest } = s
    const link = reported(change, now)
    return link ? { ...rest, m17_gateway: link } : rest
  }
  if (variant === 'failed' && s.m17_gateway) {
    return { ...s, m17_gateway: { ...s.m17_gateway, action: 'failed', reason: 'rejected' } }
  }
  return s
}

/** The `m17` entry of `GET /api/v1/links`. */
export function demoM17Provider(now: number) {
  const current = change ? change.link : { reflector: M17_REFLECTOR, module: M17_MODULE }
  return {
    mode: 'm17',
    call_mode: 'M17',
    capabilities: {
      how: 'restart',
      actions: ['link', 'unlink'],
      targets: {
        kind: 'm17-reflectors',
        format: '<reflector> <module>',
        reflectors: variant === 'no-list' ? [] : [...DEMO_M17_REFLECTORS],
        modules: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        current: { reflector: current?.reflector ?? null, module: current?.module ?? null },
      },
      parrot: { how: 'radio', destination: 'ECHO' },
    },
    state: { gateway: withDemoM17Link(m17SnapshotAt(now), now).m17_gateway ?? null },
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** `<reflector> <module>` checked as the hotspot checks it. */
function target(text: string): { reflector: string; module: string } | Response {
  const parts = text.trim().split(/\s+/).filter(Boolean)
  if (parts.length !== 2) return json({ error: 'Choose a reflector and a module, like M17-M17 C.' }, 422)
  const [reflector, module] = parts.map((p) => p.toUpperCase()) as [string, string]
  if (!/^[A-Z]$/.test(module)) return json({ error: 'A module is one letter, A to Z. Check the module and try again.' }, 422)
  if (variant === 'no-list') {
    return json(
      { error: "The hotspot doesn't have its M17 reflector list yet. Wait a few minutes for it to download, then try again." },
      503,
    )
  }
  if (!DEMO_M17_REFLECTORS.includes(reflector)) {
    return json({ error: `${reflector} isn't in the M17 reflector list. Choose a reflector from the list.` }, 422)
  }
  return { reflector, module }
}

/** The answer to `POST /api/v1/links/m17` once no call is on air: the
 * config apply's answer, as on a hotspot. */
export function demoM17Change(body: { action?: unknown; target?: unknown }, now: number): Response {
  let link: Change['link'] = null
  if (body.action === 'link') {
    const checked = target(typeof body.target === 'string' ? body.target : '')
    if (checked instanceof Response) return checked
    link = checked
  }
  change = { link, saved: now, ready: now + DEMO_M17_RESTART_MS }
  return json({
    applied: true,
    report: { config_changed: true, changed: ['m17-gateway.ini'], restarted: ['m17-gateway'], restart_errors: [] },
    waited: false,
  })
}

/** Whether the scenario has an M17 call on air. */
export const demoM17OnAir = (now: number) => m17SnapshotAt(now).last_heard.some((c) => c.state === 'start')

/** Hold a link request while an M17 call is on air. Resolves with nothing
 * once it has ended, or with the hotspot's refusal when it outlasts the
 * hold; rejects, changing nothing, when the page stops waiting. */
export async function demoM17Hold(
  now: () => number = Date.now,
  signal?: AbortSignal,
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<Response | undefined> {
  for (let held = 0; demoM17OnAir(now()); held += DEMO_M17_POLL_MS) {
    if (held >= DEMO_M17_HOLD_MS) {
      return json(
        {
          applied: false,
          error: 'A call is still in progress on M17, so nothing was changed. Apply now to interrupt it, or try again later.',
          busy: ['M17'],
        },
        409,
      )
    }
    await sleep(DEMO_M17_POLL_MS)
    if (signal?.aborted) throw new DOMException('The wait was stopped.', 'AbortError')
  }
  return undefined
}
