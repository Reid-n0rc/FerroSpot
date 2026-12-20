// Device class from the viewport width, matching the CSS breakpoints
// (docs/ux.md, "Small screens: curate, then page"): phone < 600 px,
// tablet 600–1023 px, desktop ≥ 1024 px.
import { useSyncExternalStore } from 'react'

export type DeviceClass = 'phone' | 'tablet' | 'desktop'

export const TABLET_QUERY = '(min-width: 600px)'
export const DESKTOP_QUERY = '(min-width: 1024px)'

/** Without `matchMedia` (old browsers, tests) the full desktop layout is used. */
export function deviceClass(match: ((q: string) => boolean) | undefined): DeviceClass {
  if (!match) return 'desktop'
  if (match(DESKTOP_QUERY)) return 'desktop'
  return match(TABLET_QUERY) ? 'tablet' : 'phone'
}

const matcher = () =>
  typeof window.matchMedia === 'function' ? (q: string) => window.matchMedia(q).matches : undefined

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  const lists = [TABLET_QUERY, DESKTOP_QUERY].map((q) => window.matchMedia(q))
  lists.forEach((l) => l.addEventListener('change', onChange))
  return () => lists.forEach((l) => l.removeEventListener('change', onChange))
}

const get = () => deviceClass(matcher())

export function useDeviceClass(): DeviceClass {
  return useSyncExternalStore(subscribe, get)
}

/** The element that scrolls the page `el` is on (decision 76, #375): its
 * `<main>` on a desktop, where the app shell scrolls inside main; on phones
 * and tablets the document (`null`: listen to `window`), so the browser's
 * pull-to-refresh works. Matches shell.css. */
export function pageScroller(el: Element, device: DeviceClass): HTMLElement | null {
  return device === 'desktop' ? el.closest('main') : null
}

/** Whether the user asked for less motion. */
export const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
