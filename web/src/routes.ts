// Route table and pure routing helpers. The server answers every non-API path
// with `index.html`, so the client decides which page a path shows.

export type RouteId =
  | 'dashboard'
  | 'activity'
  | 'links'
  | 'config'
  | 'profiles'
  | 'system'
  | 'simple'

export interface Route {
  id: RouteId
  path: string
  /** Page heading and document title. */
  title: string
  /** Short label for the main navigation. */
  navLabel: string
  /** What the page will hold, shown while it is still a skeleton. */
  summary: string
  /** Full-screen view without the site header (kiosk displays). */
  kiosk?: boolean
}

// Skeleton pages are filled in by later issues: activity #39, config #40,
// profiles #43, system #28 and #12, simple #36.
export const ROUTES: readonly Route[] = [
  {
    id: 'dashboard',
    path: '/',
    title: 'Dashboard',
    navLabel: 'Dashboard',
    summary: 'Radio, services, recent calls and system health.',
  },
  {
    id: 'activity',
    path: '/activity',
    title: 'Activity',
    navLabel: 'Activity',
    summary: 'The full last-heard history, with filters and callsign search.',
  },
  {
    id: 'links',
    path: '/links',
    title: 'Links',
    navLabel: 'Links',
    summary: 'DMR networks and the YSF reflector: login state and linking.',
  },
  {
    id: 'config',
    path: '/config',
    title: 'Configuration',
    navLabel: 'Config',
    summary:
      'Station, modem, RF, DMR, YSF and MQTT settings, checked as you type, with a preview of ' +
      'what changes and which services restart before you apply.',
  },
  {
    id: 'profiles',
    path: '/profiles',
    title: 'Profiles',
    navLabel: 'Profiles',
    summary: 'Saved configurations you can switch between.',
  },
  {
    id: 'system',
    path: '/system',
    title: 'System',
    navLabel: 'System',
    summary: 'Services, logs, backup and restore.',
  },
  {
    id: 'simple',
    path: '/simple',
    title: 'Simple view',
    navLabel: 'Simple view',
    summary: 'The live caller and recent activity in large type, for a kiosk screen.',
    kiosk: true,
  },
]

export const APP_NAME = 'FerroSpot'

/** Drop trailing slashes so `/config/` and `/config` are the same page. */
export function normalisePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

/** The route for a path, or `undefined` for the not-found page. Paths are
 * case-sensitive. */
export function matchRoute(pathname: string): Route | undefined {
  const path = normalisePath(pathname)
  return ROUTES.find((r) => r.path === path)
}

/** Browser tab title: the page first, so tabs stay distinguishable. */
export function documentTitle(route: Route | undefined, callsign?: string): string {
  const site = callsign ? `${callsign} · ${APP_NAME}` : APP_NAME
  if (route === undefined) {
    return `Page not found · ${site}`
  }
  return route.id === 'dashboard' ? site : `${route.title} · ${site}`
}

/** Whether a click on a link should be handled by the client-side router:
 * a plain primary-button click that nothing else has handled. Modified clicks
 * (new tab, new window, download) are left to the browser. */
export function isPlainLeftClick(e: {
  button: number
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  defaultPrevented: boolean
}): boolean {
  return (
    e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented
  )
}

/** Routes listed in the main navigation, in order. */
export const NAV_ROUTES: readonly Route[] = ROUTES.filter((r) => !r.kiosk)
