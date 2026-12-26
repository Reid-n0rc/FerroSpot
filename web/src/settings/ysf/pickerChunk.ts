// The YSF startup picker's own chunk (#353), and its preload (#671). Network
// logins starts the download when it opens (pages.ts `preload`), beside the
// config rather than after it; StartupSection then draws a picker that is
// already in without suspending (see there for why that matters).
import type { ComponentType } from 'react'
import type { SectionProps } from '../Fields.tsx'

let loaded: ComponentType<SectionProps> | undefined

/** The picker, once its chunk has loaded. */
export const loadedPicker = (): ComponentType<SectionProps> | undefined => loaded

/** Loads the picker's chunk; the browser fetches a module only once. */
export const loadPicker = () =>
  import('./StartupPicker.tsx').then((m) => {
    loaded = m.default
    return m
  })

/** Starts the picker's chunk download. A failure here is left to the
 * picker's own load, which reloads the page once (chunk.ts). */
export function preloadStartupPicker(): Promise<void> {
  return loadPicker().then(
    () => undefined,
    () => undefined,
  )
}
