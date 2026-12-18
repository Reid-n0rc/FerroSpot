import Link from './Link.tsx'
import { NAV_ROUTES, type Route } from './routes.ts'
import { activityStatus, useServiceActivity } from './serviceActivity.ts'
import { nextThemePref, themeLabel, useThemePref } from './theme.ts'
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

function ThemeToggle() {
  const [pref, setPref] = useThemePref()
  const next = nextThemePref(pref)
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={() => setPref(next)}
      title={`Switch to ${themeLabel(next).toLowerCase()} theme`}
      data-testid="theme-toggle"
    >
      Theme: {themeLabel(pref)}
    </button>
  )
}

/** Site header: station, main navigation, service activity, theme. */
export default function Header({ current, callsign }: { current?: Route; callsign?: string }) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link to="/" className="brand">
          <span className="brand-name">FerroSpot</span>
          {callsign && (
            <>
              {' '}
              <span className="brand-callsign" data-testid="station-callsign">
                {callsign}
              </span>
            </>
          )}
        </Link>
        <nav aria-label="Main" className="site-nav">
          <ul>
            {NAV_ROUTES.map((r) => (
              <li key={r.id}>
                <Link to={r.path} aria-current={r.id === current?.id ? 'page' : undefined}>
                  {r.navLabel}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="header-tools">
          <ServiceActivityIndicator />
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
