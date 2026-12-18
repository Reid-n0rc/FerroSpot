// Run state of the supervised services (`GET /api/v1/services`, #115): is
// each program running, not only has it sent an MQTT message. Pure mapping
// plus one polling hook; the Services card shows it.
import { useEffect, useState } from 'react'
import { getServices, type RunState, type ServicesReply } from './api.ts'
import { age } from './format.ts'
import { summaryStatus, type Status } from './status.ts'

export interface ServiceRun {
  /** s6 service name. */
  name: string
  state: RunState
  /** When the service last went up or down (ms since epoch), if known. */
  since?: number
}

/** s6 service name for each Services card row (feed ids differ). */
export const S6_NAME: Record<string, string> = {
  'mqtt-broker': 'mosquitto',
  'mmdvm-host': 'mmdvm-host',
  'dmr-gateway': 'dmrgateway',
  'ysf-gateway': 'ysfgateway',
}

/** The decoded reply as card rows. `fetchedAt` turns the relative
 * `for_secs` into a point in time. */
export function serviceRuns(reply: ServicesReply, fetchedAt: number): ServiceRun[] {
  return reply.services.map(({ name, state, for_secs }) =>
    for_secs === undefined ? { name, state } : { name, state, since: fetchedAt - for_secs * 1000 },
  )
}

/** `8 s`, `5 min`, `3 h`, `2 d`: `age()` without the "ago". */
function span(since: number, now: number): string {
  const a = age(new Date(since).toISOString(), now)
  return a === 'just now' ? '1 s' : a.replace(/ ago$/, '')
}

/** What the feed says: secondary detail once the supervisor state is known. */
function lastMessage(last: string | undefined, now: number): string {
  return last ? `Last message ${age(last, now)}` : 'No messages yet'
}

/** Status of one Services row. Without a supervisor state (not under s6, an
 * older backend, the API unreachable) it falls back to the feed alone.
 * `reports`: the program publishes MQTT status (the broker doesn't). */
export function serviceStatus(
  run: ServiceRun | undefined,
  last: string | undefined,
  now: number,
  reports = true,
): Status {
  const feed = reports ? lastMessage(last, now) : undefined
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ') || undefined
  const since = run?.since
  switch (run?.state) {
    case 'running':
      return {
        tone: 'ok',
        text: 'Running',
        detail: join(since === undefined ? undefined : `Up ${span(since, now)}`, feed),
      }
    case 'starting':
      return { tone: 'pending', text: 'Starting', detail: feed }
    case 'waiting_for_config':
      return {
        tone: 'warn',
        text: 'Waiting for setup',
        detail: 'Starts when you save a configuration',
      }
    case 'off':
      return { tone: 'ok', text: 'Off', detail: 'Turned off in your configuration' }
    case 'restarting':
      return { tone: 'pending', text: 'Restarting', detail: 'Starting again in a moment' }
    case 'stopping':
      return { tone: 'pending', text: 'Stopping' }
    case 'stopped':
      return {
        tone: 'error',
        text: 'Stopped',
        detail: 'Not running. Restart the FerroSpot container to start it again',
      }
    case 'unknown':
    case undefined:
      if (!reports) return { tone: 'pending', text: 'Unknown' }
      return last
        ? { tone: 'ok', text: 'Reporting', detail: lastMessage(last, now) }
        : { tone: 'pending', text: 'No messages yet' }
  }
}

/** The Services header: how many run once the supervisor has answered (the
 * worst state sets the tone); until then how many report over MQTT. */
export function servicesSummary(rows: readonly (readonly [string, string, string | undefined])[], runs: ServiceRun[]): Status {
  if (runs.length > 0) {
    const up = runs.filter((r) => r.state === 'running' || r.state === 'off').length
    const worst = summaryStatus(runs.map((r) => serviceStatus(r, undefined, 0)))
    return { tone: worst.tone, text: `${up}/${runs.length} running` }
  }
  const reporting = rows.filter(([, , last]) => last).length
  return { tone: reporting === rows.length ? 'ok' : 'pending', text: `${reporting}/${rows.length} reporting` }
}

/** How often the run state is re-read while the page is visible. One small
 * request; the server reads four 35-byte files. */
export const SERVICES_REFRESH_MS = 3_000

/** A request slower than this counts as failed: the card stops claiming a
 * state it can no longer confirm. */
export const SERVICES_TIMEOUT_MS = 5_000

/** Poll the run state while the page is visible; refresh on focus. One
 * request at a time: a tick while one is in flight is skipped, not stacked.
 * `[]` until the first answer and after a failed or timed-out one, so a stale
 * "Running" never stays on screen (the card then falls back to the feed). */
export function useServiceRuns(): ServiceRun[] {
  const [runs, setRuns] = useState<ServiceRun[]>([])
  useEffect(() => {
    type Request = { ctrl: AbortController; timeout: ReturnType<typeof setTimeout> }
    let inFlight: Request | undefined
    const settle = (req: Request, next: ServiceRun[]) => {
      // Timed out or unmounted meanwhile (unmounting clears `inFlight`).
      if (inFlight !== req) return
      clearTimeout(req.timeout)
      inFlight = undefined
      setRuns(next)
    }
    const load = () => {
      if (inFlight || document.visibilityState === 'hidden') return
      const ctrl = new AbortController()
      const req: Request = {
        ctrl,
        // Clears the state even if the request never settles.
        timeout: setTimeout(() => {
          settle(req, [])
          ctrl.abort()
        }, SERVICES_TIMEOUT_MS),
      }
      inFlight = req
      getServices(ctrl.signal).then(
        (reply) => settle(req, serviceRuns(reply, Date.now())),
        () => settle(req, []),
      )
    }
    load()
    const timer = setInterval(load, SERVICES_REFRESH_MS)
    window.addEventListener('focus', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', load)
      document.removeEventListener('visibilitychange', load)
      if (inFlight) {
        clearTimeout(inFlight.timeout)
        inFlight.ctrl.abort()
        inFlight = undefined
      }
    }
  }, [])
  return runs
}
