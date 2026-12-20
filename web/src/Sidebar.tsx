import { useState } from 'react'
import { signOut, useAuth } from './auth/session.ts'
import { BrandIcon } from './BrandMark.tsx'
import { DisplaySettingsButton } from './DisplaySettings.tsx'
import Icon, { type IconName } from './icons.tsx'
import Link from './Link.tsx'
import { SECTIONS, type Route } from './routes.ts'
import { loadCollapsed, saveCollapsed } from './sidebarPrefs.ts'
import { nextThemePref, themeLabel, useThemePref, type ThemePref } from './theme.ts'

const THEME_ICON: Record<ThemePref, IconName> = { system: 'monitor', light: 'sun', dark: 'moon' }

export function ThemeToggle() {
  const [pref, setPref] = useThemePref()
  const next = nextThemePref(pref)
  return (
    <button
      type="button"
      className="nav-button"
      onClick={() => setPref(next)}
      title={`Switch to ${themeLabel(next).toLowerCase()} theme`}
      data-testid="theme-toggle"
    >
      <Icon name={THEME_ICON[pref]} />
      <span className="nav-label">Theme: {themeLabel(pref)}</span>
    </button>
  )
}

function NavLink({ to, icon, label, current }: { to: string; icon: IconName; label: string; current: boolean }) {
  return (
    <li>
      <Link to={to} aria-current={current ? 'page' : undefined} title={label}>
        <Icon name={icon} />
        <span className="nav-label">{label}</span>
      </Link>
    </li>
  )
}

/** The About page (#259): a link styled like the tool buttons beside it. */
export function AboutLink({ current, onClick }: { current?: boolean; onClick?: () => void }) {
  return (
    <Link
      to="/about"
      className="nav-button"
      aria-current={current ? 'page' : undefined}
      title="About FerroSpot"
      onClick={onClick}
      data-testid="about-link"
    >
      <Icon name="info" />
      <span className="nav-label">About</span>
    </Link>
  )
}

/** Shown to someone signed in only; a viewer gets the header's "Sign in". */
export function SignOutButton() {
  const auth = useAuth()
  if (auth.status !== 'signed-in') return null
  const who = auth.user.username
  return (
    <button
      type="button"
      className="nav-button"
      onClick={() => void signOut()}
      title={`Sign out (${who})`}
      data-testid="sign-out"
    >
      <Icon name="logout" />
      <span className="nav-label">Sign out</span>
    </button>
  )
}

/** Main navigation: a sidebar (≥ 1024 px, collapsible), an icon rail
 * (600–1023 px) or a bottom tab bar (< 600 px). The layout is pure CSS. */
export default function Sidebar({ current }: { current?: Route }) {
  const [collapsed, setCollapsed] = useState(() => loadCollapsed(window.localStorage))
  const toggle = () => {
    saveCollapsed(window.localStorage, !collapsed)
    setCollapsed(!collapsed)
  }
  const operate = SECTIONS.filter((s) => s.id !== 'settings')
  const settings = SECTIONS.find((s) => s.id === 'settings')!
  return (
    <aside className="sidebar" data-collapsed={collapsed || undefined}>
      <Link to="/" className="brand" title="FerroSpot">
        <span className="brand-mark">
          <BrandIcon size={22} />
        </span>
        <span className="nav-label brand-name">FerroSpot</span>
      </Link>
      <nav aria-label="Main" className="site-nav">
        <ul className="nav-main">
          {operate.map((s) => (
            <NavLink key={s.id} to={s.path} icon={s.icon} label={s.label} current={current?.section === s.id} />
          ))}
        </ul>
        <ul className="nav-settings">
          <NavLink
            to={settings.path}
            icon={settings.icon}
            label={settings.label}
            current={current?.section === 'settings'}
          />
        </ul>
      </nav>
      <div className="sidebar-tools">
        <ThemeToggle />
        <DisplaySettingsButton />
        <AboutLink current={current?.id === 'about' || current?.id === 'attributions'} />
        <SignOutButton />
        <button
          type="button"
          className="nav-button collapse-toggle"
          onClick={toggle}
          aria-pressed={collapsed}
          data-testid="sidebar-toggle"
        >
          <Icon name="panel" />
          <span className="nav-label">Collapse sidebar</span>
        </button>
      </div>
    </aside>
  )
}
