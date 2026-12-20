// Client-side navigation over the History API, without a router library.
import { useSyncExternalStore } from 'react'
import { appPath, withBase } from './base.ts'

/** Fired on `window` after `navigate` changes the URL (pushState fires nothing). */
const NAVIGATE_EVENT = 'ferrospot:navigate'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange)
  window.addEventListener(NAVIGATE_EVENT, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(NAVIGATE_EVENT, onChange)
  }
}

/** The app's path now (`/activity`), without the base path (base.ts). */
export const currentPath = (): string => appPath(window.location.pathname)
const getPathname = currentPath
const getSearch = () => window.location.search

/** The current path; re-renders on navigation and on back/forward. */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, getPathname)
}

/** The query string (`?call=N0CALL`, or `''`); re-renders when it changes,
 * including through `replace` on the same path. */
export function useSearch(): string {
  return useSyncExternalStore(subscribe, getSearch)
}

/** Go to a same-origin path without reloading the page. Going to the page
 * already shown does nothing. */
export function navigate(to: string): void {
  const { pathname, search, hash } = window.location
  const target = withBase(to)
  if (target === pathname + search + hash) {
    return
  }
  window.history.pushState(null, '', target)
  // The new page starts at its top: the document scrolls on phones and
  // tablets, <main> on a desktop (decision 76).
  window.scrollTo(0, 0)
  document.getElementById('main')?.scrollTo?.(0, 0)
  window.dispatchEvent(new Event(NAVIGATE_EVENT))
}

/** Swap the current history entry for `to` (redirects: Back skips the old path). */
export function replace(to: string): void {
  window.history.replaceState(null, '', withBase(to))
  window.dispatchEvent(new Event(NAVIGATE_EVENT))
}
