// Which grid layout the window is in (#426): the wide one from
// `NARROW_BELOW` up, else the narrow desktop one. Without `matchMedia`
// (tests, old browsers) the wide one.
import { useSyncExternalStore } from 'react'
import { type Breakpoint, NARROW_BELOW } from './breakpoints.ts'

export const WIDE_QUERY = `(min-width: ${NARROW_BELOW}px)`

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  const list = window.matchMedia(WIDE_QUERY)
  list.addEventListener('change', onChange)
  return () => list.removeEventListener('change', onChange)
}

const get = (): Breakpoint =>
  typeof window.matchMedia !== 'function' || window.matchMedia(WIDE_QUERY).matches ? 'desktop' : 'desktopNarrow'

export function useGridBreakpoint(): Breakpoint {
  return useSyncExternalStore(subscribe, get)
}
