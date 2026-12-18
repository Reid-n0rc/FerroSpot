// Every route of the dashboard. The performance, accessibility, keyboard and
// layout checks run on each one, opened as a first load (bookmark or reload).
// Paths and titles follow the app shell's route table (web/src/routes.ts, #33).
//
// A route counts as built when its page shows its own top-level heading.
// `planned` names the issue that fills a route in; while a planned route is
// missing, its checks skip with a note. Routes without `planned` must always
// be built: a missing one fails. Add a new route here in the PR that adds it.

export interface Route {
  /** URL path. */
  path: string
  /** Short name, used in test titles and reports. */
  name: string
  /** The page's `h1`, which shows the route has rendered. */
  heading: RegExp
  /** The issue that builds or fills the route, while it may not exist yet. */
  planned?: string
}

export const ROUTES: Route[] = [
  // `FerroSpot` before the app shell (#33), `Dashboard` after it.
  { path: '/', name: 'dashboard', heading: /^(FerroSpot|Dashboard)$/ },
  { path: '/activity', name: 'activity', heading: /^Activity$/, planned: '#33, #39' },
  { path: '/links', name: 'links', heading: /^Links$/, planned: '#33' },
  { path: '/config', name: 'configuration', heading: /^Configuration$/, planned: '#33, #40' },
  { path: '/profiles', name: 'profiles', heading: /^Profiles$/, planned: '#33, #43' },
  // Services, logs (#28), backup and restore (#12).
  { path: '/system', name: 'system', heading: /^System$/, planned: '#33, #28' },
  // Runs on another device (an old tablet or phone used as a wall display),
  // never on the Pi, which is headless.
  { path: '/simple', name: 'simple view', heading: /^Simple view$/, planned: '#33, #36' },
]

/** Skip note for a route that does not exist yet. */
export const plannedNote = (r: Route) =>
  `${r.path} (${r.name}) is not built yet (${r.planned ?? 'no issue'}); it is checked as soon as it shows its heading`
