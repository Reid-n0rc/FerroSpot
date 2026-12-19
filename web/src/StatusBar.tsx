import { useCallback, useState } from 'react'
import { loginUrl, useAuth } from './auth/session.ts'
import { useConnectionLost, useStatusFeed } from './connection.ts'
import { DisplaySettingsButton } from './DisplaySettings.tsx'
import Icon from './icons.tsx'
import Link from './Link.tsx'
import LivePill from './LivePill.tsx'
import { usePathname, useSearch } from './location.ts'
import Sheet from './Sheet.tsx'
import { useNow } from './ticker.ts'
import { AboutLink, ThemeToggle } from './Sidebar.tsx'
import { activityStatus, useServiceActivity } from './serviceActivity.ts'
import type { Status } from './status.ts'
import { statusBarModel, type NowSlot } from './statusBar.ts'
import StatusChip from './tiles/StatusChip.tsx'
import ToneIcon from './ToneIcon.tsx'

/** Shown on every page while a config apply or service restart runs. The
 * live region is always rendered, so screen readers announce the change. */
function ServiceActivityIndicator() {
  const status = activityStatus(useServiceActivity())
  return (
    <div className="activity-slot" role="status" data-testid="service-activity">
      {status && (
        <span className="badge" data-tone={status.tone} aria-busy="true">
          <ToneIcon tone={status.tone} />
          {status.text}
          {status.detail && <span className="activity-detail">{status.detail}</span>}
        </span>
      )}
    </div>
  )
}

function Now({ now }: { now: NowSlot }) {
  if (!now.active) {
    return (
      <div className="sb-now" data-testid="now">
        <span className="sb-now-idle">{now.text}</span>
      </div>
    )
  }
  return (
    <div className="sb-now" data-active={now.dir} data-testid="now">
      <span className="dir-tag" data-dir={now.dir}>
        <span className="live-dot" aria-hidden="true" />
        {now.dir}
      </span>
      <span className="mode-tag" data-mode={now.modeKey}>
        {now.mode}
      </span>
      <span className="callsign" translate="no">
        {now.from}
      </span>
      <span className="sb-target">
        <span className="visually-hidden">to </span>
        <span aria-hidden="true">→ </span>
        {now.to}
      </span>
      <span className="sb-timer">{now.timer}</span>
    </div>
  )
}

/** A labelled pill: "Modem Open". */
function Pill({ label, status, testId }: { label: string; status: Status; testId: string }) {
  return (
    <span className="pill" data-tone={status.tone} data-testid={testId} title={status.detail}>
      <ToneIcon tone={status.tone} />
      <span className="pill-label">{label}</span>
      <span className="pill-text">{status.text}</span>
    </span>
  )
}

/** "Sign in" for an anonymous viewer (decision 53), back to this page after. */
function SignInButton() {
  const viewer = useAuth().status === 'viewer'
  const to = usePathname() + useSearch()
  if (!viewer) return null
  return (
    <Link to={loginUrl(to)} className="button primary sign-in-button" data-testid="sign-in">
      <Icon name="lock" />
      <span className="sign-in-label">Sign in</span>
    </Link>
  )
}

/** The persistent bar above every page but the kiosk view (docs/ux.md). */
export default function StatusBar({ callsign, onSearch }: { callsign?: string; onSearch: () => void }) {
  const feed = useStatusFeed()
  const model = statusBarModel(feed, useNow(), useConnectionLost())
  const [sheet, setSheet] = useState(false)
  const close = useCallback(() => setSheet(false), [])
  const pills = (prefix: string) => (
    <>
      <Pill label="Modem" status={model.modem} testId={`${prefix}modem`} />
      {model.links.map((l) => (
        <Pill key={l.id} label={l.label} status={l.status} testId={`${prefix}link-${l.id}`} />
      ))}
      {model.feedProblem && <Pill label="Feed" status={model.feedProblem} testId={`${prefix}feed`} />}
    </>
  )
  return (
    <header className="status-bar">
      <LivePill />
      {/* Station slot: shown once the callsign is known (the snapshot doesn't carry it yet). */}
      {callsign && (
        <div className="sb-station" data-testid="station">
          <span className="callsign" translate="no" data-testid="station-callsign">
            {callsign}
          </span>
        </div>
      )}
      <Now now={model.now} />
      <div className="sb-slots">{pills('sb-')}</div>
      <button
        type="button"
        className="sb-health"
        onClick={() => setSheet(true)}
        aria-haspopup="dialog"
        data-testid="health-pill"
      >
        <span className="pill" data-tone={model.health.tone}>
          <ToneIcon tone={model.health.tone} />
          <span className="visually-hidden">Status: </span>
          {model.health.text}
        </span>
      </button>
      <ServiceActivityIndicator />
      <button
        type="button"
        className="search-button"
        onClick={onSearch}
        aria-label="Search, Ctrl K"
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Icon name="search" />
        <span className="search-label" aria-hidden="true">
          Search
        </span>{' '}
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>
      <SignInButton />
      {sheet && (
        <Sheet title="Hotspot status" onClose={close} testId="status-sheet">
          <dl className="status-list">
            {[
              ['Now', model.now.active ? `${model.now.dir} ${model.now.mode} ${model.now.from} → ${model.now.to}` : 'Idle'],
            ].map(([k, v]) => (
              <div className="status-row" key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
            {[['Modem', model.modem] as const, ...model.links.map((l) => [l.label, l.status] as const), ['Live feed', model.connection] as const].map(
              ([k, st]) => (
                <div className="status-row" key={k}>
                  <dt>{k}</dt>
                  <dd>
                    <StatusChip tone={st.tone} text={st.text} />
                    {st.detail && <span className="detail">{st.detail}</span>}
                  </dd>
                </div>
              ),
            )}
          </dl>
          <div className="sheet-actions">
            <ThemeToggle />
            <DisplaySettingsButton before={close} />
            <AboutLink onClick={close} />
          </div>
        </Sheet>
      )}
    </header>
  )
}
