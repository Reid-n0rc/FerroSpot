import { useEffect, useState } from 'react'
import { getConfigStatus, getHealth, type ConfigStatus, type Health } from './api.ts'
import { useNow, useStatusFeed, type Call, type Snapshot } from './feed.ts'
import {
  age,
  callBer,
  callDuration,
  callMode,
  callLoss,
  callNote,
  callRssi,
  callSource,
  clock,
  isActive,
} from './format.ts'
import {
  configStatus,
  feedStatus,
  healthStatus,
  modemStatus,
  isDegraded,
  modeStatus,
  summaryStatus,
  ysfLinkStatus,
  type Load,
  type Status,
  type Tone,
} from './status.ts'

/** How often REST status is re-fetched (also on window focus). */
export const REFRESH_MS = 30_000

/** Fetch now, every `REFRESH_MS` and when the window regains focus. The last
 * result stays on screen while a refresh is in flight. */
function useApi<T>(fetcher: (signal: AbortSignal) => Promise<T>): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: 'loading' })
  useEffect(() => {
    let ctrl = new AbortController()
    const load = () => {
      ctrl.abort()
      ctrl = new AbortController()
      const signal = ctrl.signal
      fetcher(signal)
        .then((data) => setResult({ state: 'ok', data }))
        .catch((err: unknown) => {
          if (!signal.aborted) {
            setResult({
              state: 'error',
              message: err instanceof Error ? err.message : String(err),
            })
          }
        })
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    window.addEventListener('focus', load)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', load)
      ctrl.abort()
    }
  }, [fetcher])
  return result
}

/** One SVG path per tone, so the status never depends on colour alone. */
const ICON_PATH: Record<Tone, string> = {
  ok: 'M3.5 8.5l3 3 6-7',
  warn: 'M8 3.5v6M8 12.5v.01',
  error: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  pending: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
}

function ToneIcon({ tone }: { tone: Tone }) {
  return (
    <svg className="badge-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d={ICON_PATH[tone]}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function StatusRow({ label, status, testId }: { label: string; status: Status; testId: string }) {
  return (
    <div className="status-row">
      <dt>{label}</dt>
      <dd data-testid={testId} aria-busy={status.tone === 'pending'}>
        <span className="badge" data-tone={status.tone}>
          <ToneIcon tone={status.tone} />
          {status.text}
        </span>
        {status.detail && <span className="detail">{status.detail}</span>}
      </dd>
    </div>
  )
}

/** Services the image always runs, in display order, with their names. */
const SERVICES: [string, string][] = [
  ['mmdvm-host', 'MMDVM-Host'],
  ['dmr-gateway', 'DMRGateway'],
  ['ysf-gateway', 'YSFGateway'],
]

function serviceList(snapshot: Snapshot | undefined): [string, string, string | undefined][] {
  const seen = snapshot?.services ?? {}
  const known = SERVICES.map(([id, name]): [string, string, string | undefined] => [
    id,
    name,
    seen[id],
  ])
  const extra = Object.keys(seen)
    .filter((id) => !SERVICES.some(([k]) => k === id))
    .sort()
    .map((id): [string, string, string | undefined] => [id, id, seen[id]])
  return [...known, ...extra]
}

function Services({ snapshot, now }: { snapshot?: Snapshot; now: number }) {
  return (
    <section aria-labelledby="services-heading" className="card">
      <h2 id="services-heading">Services</h2>
      <dl className="status-list">
        {serviceList(snapshot).map(([id, name, last]) => (
          <StatusRow
            key={id}
            label={name}
            testId={`service-${id}`}
            status={
              last
                ? {
                    tone: 'ok',
                    text: 'Reporting',
                    detail: `Last message ${age(last, now)}`,
                  }
                : { tone: 'pending', text: 'No messages yet' }
            }
          />
        ))}
      </dl>
    </section>
  )
}

function CallRow({ call, now }: { call: Call; now: number }) {
  const active = isActive(call)
  const note = callNote(call)
  return (
    <tr data-active={active || undefined}>
      <td className="time">{clock(call.started)}</td>
      <th scope="row">
        <span className="callsign">{call.from}</span>
        {call.from_id !== undefined && call.from !== String(call.from_id) && (
          <span className="detail"> {call.from_id}</span>
        )}
      </th>
      <td>{callMode(call)}</td>
      <td>{call.to}</td>
      <td>{callSource(call)}</td>
      <td className="num">
        {active ? (
          <span className="badge" data-tone="ok">
            <svg
              className="badge-icon live-dot"
              viewBox="0 0 16 16"
              aria-hidden="true"
              focusable="false"
            >
              <circle cx="8" cy="8" r="4.5" fill="currentColor" />
            </svg>
            On air {callDuration(call, now)}
          </span>
        ) : (
          <>
            {callDuration(call, now)}
            {note && (
              <span className="badge" data-tone="warn">
                <ToneIcon tone="warn" />
                {note}
              </span>
            )}
          </>
        )}
      </td>
      <td className="num">{callBer(call)}</td>
      <td className="num">{callRssi(call)}</td>
      <td className="num">{callLoss(call)}</td>
    </tr>
  )
}

function LastHeard({ snapshot, now }: { snapshot?: Snapshot; now: number }) {
  const calls = snapshot?.last_heard ?? []
  return (
    <section aria-labelledby="heard-heading" className="card wide">
      <h2 id="heard-heading">Last heard</h2>
      {calls.length === 0 ? (
        <p className="empty">No radio activity yet.</p>
      ) : (
        // Scrolls sideways on narrow screens; focusable so keyboards can scroll it.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div className="table-scroll" tabIndex={0} role="region" aria-labelledby="heard-heading">
          <table className="heard" data-testid="last-heard">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Callsign</th>
                <th scope="col">Mode</th>
                <th scope="col">Target</th>
                <th scope="col">Source</th>
                <th scope="col" className="num">
                  Duration
                </th>
                <th scope="col" className="num">
                  BER
                </th>
                <th scope="col" className="num">
                  RSSI
                </th>
                <th scope="col" className="num">
                  Loss
                </th>
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                <CallRow
                  key={`${c.started}-${c.mode}-${c.slot ?? 0}-${c.from}`}
                  call={c}
                  now={now}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/** System health: one "All OK" line while healthy; expanded, highlighted and
 * moved to the top of the page when anything is degraded. */
function System({ rows }: { rows: [string, Status, string][] }) {
  const summary = summaryStatus(rows.map(([, s]) => s))
  const degraded = isDegraded(summary)
  // Open on trouble, fold again when fixed; the user can still toggle in between.
  // Set during render, not in an effect, so the old state is never painted.
  const [open, setOpen] = useState(degraded)
  const [wasDegraded, setWasDegraded] = useState(degraded)
  if (degraded !== wasDegraded) {
    setWasDegraded(degraded)
    setOpen(degraded)
  }
  return (
    <section
      aria-labelledby="system-heading"
      className="card system"
      data-degraded={degraded || undefined}
      data-testid="system"
    >
      <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <h2 id="system-heading">System</h2>
          <span className="badge" data-tone={summary.tone} data-testid="system-summary">
            <ToneIcon tone={summary.tone} />
            {summary.text}
          </span>
        </summary>
        <dl className="status-list">
          {rows.map(([label, status, testId]) => (
            <StatusRow key={testId} label={label} status={status} testId={testId} />
          ))}
        </dl>
      </details>
    </section>
  )
}

export default function App() {
  const health = useApi<Health>(getHealth)
  const config = useApi<ConfigStatus>(getConfigStatus)
  const feed = useStatusFeed()
  const now = useNow()

  return (
    <main>
      <header>
        <h1>FerroSpot</h1>
        <p className="subtitle">Digital voice hotspot</p>
      </header>
      <div className="grid">
        <section aria-labelledby="radio-heading" className="card radio">
          <h2 id="radio-heading">Radio</h2>
          <dl className="status-list">
            <StatusRow label="Modem" status={modemStatus(feed)} testId="modem" />
            <StatusRow label="Mode" status={modeStatus(feed)} testId="mode" />
            <StatusRow label="YSF reflector" status={ysfLinkStatus(feed)} testId="ysf-link" />
          </dl>
        </section>
        <Services snapshot={feed.snapshot} now={now} />
        <LastHeard snapshot={feed.snapshot} now={now} />
        <System
          rows={[
            ['Backend', healthStatus(health), 'health'],
            ['Configuration', configStatus(config), 'config'],
            ['Live feed', feedStatus(feed), 'feed'],
          ]}
        />
      </div>
    </main>
  )
}
