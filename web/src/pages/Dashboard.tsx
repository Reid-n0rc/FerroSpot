import { memo, useEffect, useState } from 'react'
import { getConfigStatus, getHealth, type ConfigStatus, type Health } from '../api.ts'
import { useNow, useStatusFeed, type Call, type Feed, type Snapshot } from '../feed.ts'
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
} from '../format.ts'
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
} from '../status.ts'
import Callsign from '../tiles/Callsign.tsx'
import StatusChip from '../tiles/StatusChip.tsx'
import Tile from '../tiles/Tile.tsx'
import TileBoundary from '../tiles/TileBoundary.tsx'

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

function StatusRow({ label, status, testId }: { label: string; status: Status; testId: string }) {
  return (
    <div className="status-row">
      <dt>{label}</dt>
      <dd data-testid={testId} aria-busy={status.tone === 'pending'}>
        <StatusChip tone={status.tone} text={status.text} />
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
    <Tile id="services" title="Services">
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
    </Tile>
  )
}

/** The live dot of a call in progress (pulses unless reduced motion is set). */
const LIVE_DOT = (
  <svg className="badge-icon live-dot" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <circle cx="8" cy="8" r="4.5" fill="currentColor" />
  </svg>
)

function CallRow({ call, now }: { call: Call; now: number }) {
  const active = isActive(call)
  const note = callNote(call)
  return (
    <tr data-active={active || undefined}>
      <td className="time">{clock(call.started)}</td>
      <th scope="row">
        <Callsign callsign={call.from} id={call.from_id} />
      </th>
      <td>{callMode(call)}</td>
      <td>{call.to}</td>
      <td>{callSource(call)}</td>
      <td className="num">
        {active ? (
          <StatusChip tone="ok" icon={LIVE_DOT} text={`On air ${callDuration(call, now)}`} />
        ) : (
          <>
            {callDuration(call, now)}
            {note && <StatusChip tone="warn" text={note} />}
          </>
        )}
      </td>
      <td className="num">{callBer(call)}</td>
      <td className="num">{callRssi(call)}</td>
      <td className="num">{callLoss(call)}</td>
    </tr>
  )
}

function LastHeard({ feed, now }: { feed: Feed; now: number }) {
  const snapshot = feed.snapshot
  const calls = snapshot?.last_heard ?? []
  return (
    <Tile
      id="heard"
      title="Last heard"
      className="wide"
      loading={!snapshot && feed.stream !== 'error'}
      skeletonLines={4}
    >
      {!snapshot && feed.stream === 'error' ? (
        <p className="empty">Radio activity shows here once the live feed reconnects.</p>
      ) : calls.length === 0 ? (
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
    </Tile>
  )
}

/** Radio state; memoised because it does not change with the 1 s clock. */
const Radio = memo(function Radio({ feed }: { feed: Feed }) {
  return (
    <Tile id="radio" title="Radio" className="radio">
      <dl className="status-list">
        <StatusRow label="Modem" status={modemStatus(feed)} testId="modem" />
        <StatusRow label="Mode" status={modeStatus(feed)} testId="mode" />
        <StatusRow label="YSF reflector" status={ysfLinkStatus(feed)} testId="ysf-link" />
      </dl>
    </Tile>
  )
})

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
          <StatusChip tone={summary.tone} text={summary.text} testId="system-summary" />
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

/** The System card's rows, computed inside its boundary. */
function SystemTile({
  health,
  config,
  feed,
}: {
  health: Load<Health>
  config: Load<ConfigStatus>
  feed: Feed
}) {
  return (
    <System
      rows={[
        ['Backend', healthStatus(health), 'health'],
        ['Configuration', configStatus(config), 'config'],
        ['Live feed', feedStatus(feed), 'feed'],
      ]}
    />
  )
}

/** The `/` page: the live dashboard. */
export default function Dashboard() {
  const health = useApi<Health>(getHealth)
  const config = useApi<ConfigStatus>(getConfigStatus)
  const feed = useStatusFeed()
  const now = useNow()

  return (
    <>
      <h1 className="visually-hidden" tabIndex={-1}>
        Dashboard
      </h1>
      {/* One error boundary per tile: a fault in one leaves the others up. */}
      <div className="grid">
        <TileBoundary title="Radio" className="radio" resetKey={feed.snapshot}>
          <Radio feed={feed} />
        </TileBoundary>
        <TileBoundary title="Services" resetKey={feed.snapshot}>
          <Services snapshot={feed.snapshot} now={now} />
        </TileBoundary>
        <TileBoundary title="Last heard" className="wide" resetKey={feed.snapshot}>
          <LastHeard feed={feed} now={now} />
        </TileBoundary>
        <TileBoundary title="System" className="system" resetKey={[health, config, feed]}>
          <SystemTile health={health} config={config} feed={feed} />
        </TileBoundary>
      </div>
    </>
  )
}
