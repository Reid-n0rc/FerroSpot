// The dashboard's cards (docs/ux.md, "Dashboard"), built from the tile kit.
import { memo, useCallback, useState } from 'react'
import type { ConfigStatus, Health } from '../api.ts'
import { callsOf, type Call, type Feed, type Snapshot } from '../feed.ts'
import {
  age,
  callBer,
  callDuration,
  callLoss,
  callMode,
  callNote,
  callRssi,
  callSource,
  clock,
  isActive,
} from '../format.ts'
import Icon from '../icons.tsx'
import ToneIcon from '../ToneIcon.tsx'
import Link from '../Link.tsx'
import Sheet from '../Sheet.tsx'
import {
  configStatus,
  feedStatus,
  healthStatus,
  isDegraded,
  modemStatus,
  modeStatus,
  summaryStatus,
  ysfLinkStatus,
  type Load,
  type Status,
} from '../status.ts'
import { direction, modeKey, statusBarModel } from '../statusBar.ts'
import type { Variant } from './layout.ts'
import Callsign from '../tiles/Callsign.tsx'
import ModeTag from '../tiles/ModeTag.tsx'
import Sparkline from '../tiles/Sparkline.tsx'
import Stat, { StatGroup } from '../tiles/Stat.tsx'
import StatusChip from '../tiles/StatusChip.tsx'
import Tile from '../tiles/Tile.tsx'
import { heartbeat } from './heartbeat.ts'
import { serviceList } from './services.ts'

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

/** A drill-down link in a card's footer. */
function More({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="more-link">
      {children}
      <Icon name="right" />
    </Link>
  )
}

const DirTag = ({ call }: { call: Call }) => (
  <span className="dir-tag" data-dir={direction(call)}>
    <span className="live-dot" aria-hidden="true" />
    {direction(call)}
  </span>
)

// --- Now -------------------------------------------------------------------

/** Calls listed under the live or last caller: more on the phone's Now page, which has the room. */
const EARLIER_ROWS = { full: 3, compact: 5 }

export function NowCard({ feed, now, variant = 'full' }: { feed: Feed; now: number; variant?: Variant }) {
  const calls = callsOf(feed.snapshot)
  const active = calls.find(isActive)
  const last = active ?? calls[0]
  /** The few calls before the one shown, so the card answers "who was on". */
  const earlier = calls.filter((c) => c !== last).slice(0, EARLIER_ROWS[variant])
  return (
    <Tile
      id="now"
      title="Now"
      className="now"
      loading={!feed.snapshot && feed.stream !== 'error'}
      skeletonLines={2}
      actions={active ? <DirTag call={active} /> : <StatusChip tone="pending" text="Idle" />}
    >
      {variant === 'compact' && <HealthLine feed={feed} now={now} />}
      {!last ? (
        <p className="empty">Nobody heard yet. The live caller shows here.</p>
      ) : (
        <div className="now-body" data-active={active ? direction(active) : undefined}>
          {!active && <p className="now-eyebrow">Last heard</p>}
          <p className="now-call">
            <Callsign callsign={last.from} id={last.from_id} />
          </p>
          <p className="now-meta">
            <ModeTag mode={last.mode} label={callMode(last)} />
            <span>
              <span className="visually-hidden">to </span>
              <span aria-hidden="true">→ </span>
              <span className="mono">{last.to}</span>
            </span>
            <span className="detail">{callSource(last) === 'RF' ? 'RF' : 'Network'}</span>
          </p>
          {active ? (
            <StatGroup>
              <Stat label="On air" value={callDuration(active, now)} />
              <Stat label="RSSI" value={active.rssi_dbm === undefined ? undefined : callRssi(active)} />
              <Stat label="BER" value={active.ber_pct === undefined ? undefined : callBer(active)} />
            </StatGroup>
          ) : (
            <p className="detail" data-testid="now-last">
              {age(last.started, now)} · {callDuration(last, now)}
            </p>
          )}
          {earlier.length > 0 && (
            <>
              <h3 className="now-earlier-title">Before that</h3>
              <ul className="now-earlier">
                {earlier.map((c) => (
                  <li key={`${c.started}-${c.from}`}>
                    <span className="callsign" translate="no">
                      {c.from}
                    </span>
                    <ModeTag mode={c.mode} />
                    <span className="detail">{age(c.started, now)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Tile>
  )
}

/** The combined health line of the phone Now page (the status bar's pill, in words). */
function HealthLine({ feed, now }: { feed: Feed; now: number }) {
  const m = statusBarModel(feed, now)
  return (
    <p className="health-line" data-testid="health-line">
      <StatusChip tone={m.health.tone} text={m.health.text} />
      <span className="detail health-items">
        {[`Modem ${m.modem.text.toLowerCase()}`, ...m.links.map((l) => `${l.label} ${l.status.text}`)].map((t) => (
          <span key={t}>{t}</span>
        ))}
      </span>
    </p>
  )
}

// --- Activity --------------------------------------------------------------

type SourceFilter = 'all' | 'rf' | 'network'

const FILTERS: [SourceFilter, string][] = [
  ['all', 'All'],
  ['rf', 'RF'],
  ['network', 'Network'],
]

/** How many calls the card lists; the Activity page has the rest. */
export const ACTIVITY_ROWS = 8
/** Rows on a phone or tablet page, which must fit without scrolling. */
export const ACTIVITY_ROWS_COMPACT = 6

function HeartbeatBar({ calls, now }: { calls: Call[]; now: number }) {
  // One slot a minute: recompute when the minute or the calls change.
  const hb = heartbeat(calls, Math.floor(now / 60_000) * 60_000 + 59_999)
  return (
    <div className="heartbeat" data-testid="heartbeat">
      <p className="heartbeat-summary">{hb.summary}</p>
      <div className="heartbeat-bar" aria-hidden="true">
        {hb.slots.map((m, i) => (
          <span key={i} data-mode={m ? modeKey(m) : undefined} />
        ))}
      </div>
      <p className="heartbeat-legend" aria-hidden="true">
        <span>60 min ago</span>
        <span>now</span>
      </p>
    </div>
  )
}

function CallDetail({ call, now }: { call: Call; now: number }) {
  const note = callNote(call)
  return (
    <>
      <p className="now-meta">
        <DirTag call={call} />
        <ModeTag mode={call.mode} label={callMode(call)} />
        {note && <StatusChip tone="warn" text={note} />}
      </p>
      <dl className="status-list">
        {(
          [
            ['Callsign', <Callsign key="c" callsign={call.from} id={call.from_id} />],
            ['Target', <span key="t" className="mono">{call.to}</span>],
            ['Source', call.source === 'rf' ? 'RF (heard on the radio)' : 'Network'],
            ['Started', `${clock(call.started)} (${age(call.started, now)})`],
            ['Duration', isActive(call) ? `On air ${callDuration(call, now)}` : callDuration(call, now)],
            ['BER', callBer(call)],
            ['RSSI', callRssi(call)],
            ['Packet loss', callLoss(call)],
          ] as const
        ).map(([k, v]) => (
          <div className="status-row" key={k}>
            <dt>{k}</dt>
            <dd className="num">{v}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

export function ActivityCard({ feed, now, variant = 'full' }: { feed: Feed; now: number; variant?: Variant }) {
  const snapshot = feed.snapshot
  const calls = callsOf(snapshot)
  const [filter, setFilter] = useState<SourceFilter>('all')
  const [open, setOpen] = useState<Call | null>(null)
  const close = useCallback(() => setOpen(null), [])
  // A malformed list fails this card only (its TileBoundary), not the page.
  if (snapshot && !Array.isArray(snapshot.last_heard)) {
    throw new Error('last_heard is not a list')
  }
  const rows = variant === 'compact' ? ACTIVITY_ROWS_COMPACT : ACTIVITY_ROWS
  const shown = calls.filter((c) => filter === 'all' || c.source === filter).slice(0, rows)
  return (
    <Tile
      id="heard"
      title="Activity"
      className="activity"
      loading={!snapshot && feed.stream !== 'error'}
      skeletonLines={4}
      footer={<More to="/activity">Show all</More>}
    >
      {!snapshot && feed.stream === 'error' ? (
        <p className="empty">Radio activity shows here once the live feed reconnects.</p>
      ) : (
        <>
          <HeartbeatBar calls={calls} now={now} />
          {variant === 'full' && (
          <div className="chips" role="group" aria-label="Source">
            {FILTERS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="chip"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
          )}
          {calls.length === 0 ? (
            <p className="empty">No radio activity yet.</p>
          ) : shown.length === 0 ? (
            <p className="empty">No {filter === 'rf' ? 'RF' : 'network'} calls in the recent list.</p>
          ) : (
            <ul className="calls" data-testid="last-heard">
              {shown.map((c) => (
                <CallRow key={`${c.started}-${c.mode}-${c.slot ?? 0}-${c.from}`} call={c} now={now} onOpen={setOpen} />
              ))}
            </ul>
          )}
        </>
      )}
      {open && (
        <Sheet title={<Callsign callsign={open.from} />} onClose={close} testId="call-sheet">
          <CallDetail call={calls.find((c) => c.started === open.started && c.from === open.from) ?? open} now={now} />
        </Sheet>
      )}
    </Tile>
  )
}

function CallRow({ call, now, onOpen }: { call: Call; now: number; onOpen: (c: Call) => void }) {
  const active = isActive(call)
  const note = callNote(call)
  return (
    <li data-active={active || undefined}>
      <button
        type="button"
        className="call-row"
        onClick={() => onOpen(call)}
        aria-label={`${call.from}, ${callMode(call)} to ${call.to}, ${callSource(call)}, ${active ? `on air ${callDuration(call, now)}` : callDuration(call, now)}${note ? `, ${note}` : ''}, at ${clock(call.started)}`}
      >
        <span className="call-time">{clock(call.started)}</span>
        <span className="call-who">
          <Callsign callsign={call.from} id={call.from_id} />
          {note && (
            <span className="badge call-note" data-tone="warn" title={note}>
              <ToneIcon tone="warn" />
              <span className="call-note-text">{note}</span>
            </span>
          )}
        </span>
        <span className="call-mode">
          <ModeTag mode={call.mode} label={callMode(call)} />
        </span>
        <span className="call-to mono">{call.to}</span>
        <span className="call-src">{callSource(call)}</span>
        <span className="call-dur">
          {active ? (
            <span className="dir-tag" data-dir={direction(call)}>
              <span className="live-dot" aria-hidden="true" />
              <span className="visually-hidden">On air </span>
              {callDuration(call, now)}
            </span>
          ) : (
            callDuration(call, now)
          )}
        </span>
      </button>
    </li>
  )
}

// --- Radio -----------------------------------------------------------------

const fmtDbm = (n: number) => `${String(n).replace('-', '\u2212')} dBm`
const fmtPct = (n: number) => `${n.toFixed(1)} %`

/** Radio state: modem, mode and the signal of recent calls. */
export const RadioCard = memo(function RadioCard({ feed, variant = 'full' }: { feed: Feed; variant?: Variant }) {
  const calls = callsOf(feed.snapshot).filter((c) => !isActive(c))
  const rssi = calls
    .filter((c) => c.rssi_dbm !== undefined)
    .slice(0, 12)
    .map((c) => c.rssi_dbm as number)
    .reverse()
  const ber = calls
    .filter((c) => c.ber_pct !== undefined)
    .slice(0, 12)
    .map((c) => c.ber_pct as number)
    .reverse()
  return (
    <Tile id="radio" title="Radio" className="radio">
      <dl className="status-list">
        <StatusRow label="Modem" status={modemStatus(feed)} testId="modem" />
        <StatusRow label="Mode" status={modeStatus(feed)} testId="mode" />
      </dl>
      {variant === 'full' && (
      <div className="spark-row">
        <div>
          <span className="stat-label">RSSI, RF calls</span>
          <Sparkline values={rssi} label="RSSI, recent RF calls" format={fmtDbm} tone="ok" />
        </div>
        <div>
          <span className="stat-label">BER, recent calls</span>
          <Sparkline values={ber} label="BER, recent calls" format={fmtPct} min={0} tone="warn" />
        </div>
      </div>
      )}
    </Tile>
  )
})

// --- Networks --------------------------------------------------------------

export const NetworksCard = memo(function NetworksCard({ feed, variant = 'full' }: { feed: Feed; variant?: Variant }) {
  const dmr: Status = !feed.snapshot
    ? { tone: 'pending', text: 'Waiting' }
    : feed.snapshot.services?.['dmr-gateway']
      ? { tone: 'ok', text: 'Gateway reporting', detail: 'Login state not reported yet' }
      : { tone: 'pending', text: 'No report' }
  return (
    <Tile id="networks" title="Networks" className="networks" footer={<More to="/networks">Open Networks</More>}>
      <dl className="status-list">
        <StatusRow label="DMR" status={dmr} testId="dmr-link" />
        <StatusRow label="YSF reflector" status={ysfLinkStatus(feed)} testId="ysf-link" />
      </dl>
      {variant === 'full' && (
        <button type="button" className="button" disabled title="Coming soon: needs the link API">
          <Icon name="link" />
          Change reflector
          <span className="soon">Soon</span>
        </button>
      )}
    </Tile>
  )
})

// --- Services --------------------------------------------------------------

export function ServicesCard({ snapshot, now }: { snapshot?: Snapshot; now: number }) {
  const list = serviceList(snapshot)
  const reporting = list.filter(([, , last]) => last).length
  return (
    <Tile
      id="services"
      title="Services"
      className="services"
      actions={
        <StatusChip
          tone={reporting === list.length ? 'ok' : 'pending'}
          text={`${reporting}/${list.length} reporting`}
        />
      }
      footer={<More to="/system">Open System</More>}
    >
      <dl className="status-list compact">
        {list.map(([id, name, last]) => (
          <StatusRow
            key={id}
            label={name}
            testId={`service-${id}`}
            status={
              last
                ? { tone: 'ok', text: 'Reporting', detail: age(last, now) }
                : { tone: 'pending', text: 'No messages yet' }
            }
          />
        ))}
      </dl>
    </Tile>
  )
}

// --- System health ---------------------------------------------------------

/** One "All OK" line while healthy; expanded and highlighted when not. */
function SystemHealth({ rows }: { rows: [string, Status, string][] }) {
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
      className="card tile system"
      data-degraded={degraded || undefined}
      data-testid="system"
    >
      <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <h2 id="system-heading">System health</h2>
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

export function HealthCard({
  health,
  config,
  feed,
}: {
  health: Load<Health>
  config: Load<ConfigStatus>
  feed: Feed
}) {
  return (
    <SystemHealth
      rows={[
        ['Backend', healthStatus(health), 'health'],
        ['Configuration', configStatus(config), 'config'],
        ['Live feed', feedStatus(feed), 'feed'],
      ]}
    />
  )
}
