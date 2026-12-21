// The path the app is served under (#205 part B, decision 84): `/`, or such
// as `/ferrospot/` behind a reverse proxy. The server names it in the page
// (`<meta name="ferrospot-base">`, only under a base path), so one build
// works at any path. Read once; the code keeps writing root paths such as
// `/api/v1/status` or `/settings`, and these helpers put them under it.

/** A base as the server writes it: `/`, or segments that each end in `/`,
 * none of them `.` or `..`. */
const SHAPE = /^\/(?:(?!\.\.?\/)[A-Za-z0-9._~-]+\/)*$/

/** The base named in `doc`, or `/` when none (or a malformed one) is. */
export function readBase(doc: Document = document): string {
  const named = doc.querySelector('meta[name="ferrospot-base"]')?.getAttribute('content') ?? ''
  return SHAPE.test(named) ? named : '/'
}

/** This page's base. */
export const BASE = readBase()

/** A root path (`/api/v1/x`, `/brand/x.svg`, `/activity`) under the base. */
export function withBase(path: string, base = BASE): string {
  return path.startsWith('/') ? base + path.slice(1) : path
}

/** The app's own path for a browser path: the base taken off. */
export function appPath(pathname: string, base = BASE): string {
  return pathname.startsWith(base) ? `/${pathname.slice(base.length)}` : pathname
}
