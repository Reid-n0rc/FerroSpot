// Device class from the viewport width, matching the CSS breakpoints
// (docs/ux.md, "Small screens: curate, then page"): phone < 600 px,
// tablet 600–1023 px, desktop ≥ 1024 px.
import { useSyncExternalStore } from 'react'

export type DeviceClass = 'phone' | 'tablet' | 'desktop'

export const TABLET_QUERY = '(min-width: 600px)'
export const DESKTOP_QUERY = '(min-width: 1024px)'
/** The short class (#713): the pager's widths on a screen at most 500 px
 * tall (a phone held sideways, an 800 x 480 panel, a desktop zoomed to
 * 400 %). Its dashboard has one column of cards at their natural height and
 * the document scrolls. The CSS follows `.dashboard[data-short]`, which
 * `Dashboard` sets from this query, so the query is written only here. */
export const SHORT_QUERY = '(max-width: 1023.98px) and (max-height: 500px)'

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

/** Whether the viewport is in the short class; never without `matchMedia`. */
export const isShort = (match: ((q: string) => boolean) | undefined): boolean => match?.(SHORT_QUERY) ?? false

function subscribeShort(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  const list = window.matchMedia(SHORT_QUERY)
  list.addEventListener('change', onChange)
  return () => list.removeEventListener('change', onChange)
}

export function useShort(): boolean {
  return useSyncExternalStore(subscribeShort, () => isShort(matcher()))
}

/** A viewport with room for the dashboard grid below the desktop width
 * (decision 81): a phone browser's desktop mode (about 980 px wide, very
 * tall) or a large tablet held upright. Whatever the pointer. */
export const TALL_WIDE_QUERY = '(min-width: 900px) and (min-height: 900px)'

function subscribeTallWide(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  const list = window.matchMedia(TALL_WIDE_QUERY)
  list.addEventListener('change', onChange)
  return () => list.removeEventListener('change', onChange)
}

const getTallWide = () => typeof window.matchMedia === 'function' && window.matchMedia(TALL_WIDE_QUERY).matches

export function useTallWide(): boolean {
  return useSyncExternalStore(subscribeTallWide, getTallWide)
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
