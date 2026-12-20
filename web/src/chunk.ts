// Lazy chunks that survive an update. Hashed chunk names change with every
// build and the old ones are deleted, so a tab opened before an update (or a
// CDN edge still on the previous demo deploy) can ask for a chunk that is
// gone. The browser then refuses the reply (often index.html, not
// JavaScript) and `import()` rejects. A page chunk reloads the page once, so
// the browser fetches the new index.html and its new chunk names; a second
// failure soon after is a real fault and goes to the page's error boundary.
import { lazy } from 'react'

/** sessionStorage key: when this tab last reloaded for a missing chunk. */
export const RELOAD_KEY = 'ferrospot.chunkReload'
/** Within this long of that reload, a failing chunk is not reloaded again. */
export const RELOAD_GUARD_MS = 30_000

function reloadedRecently(now: number): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY))
    if (now - last < RELOAD_GUARD_MS) return true
    window.sessionStorage.setItem(RELOAD_KEY, String(now))
    return false
  } catch {
    // No storage, no loop guard: never reload.
    return true
  }
}

/** Wraps a chunk loader: on failure, reload the page once (see above). While
 * the page reloads, the promise never settles, so Suspense keeps its fallback
 * instead of flashing the error screen. */
export function reloadOnce<T>(load: () => Promise<T>, reload = () => window.location.reload()): () => Promise<T> {
  return () =>
    load().catch((error: unknown) => {
      if (reloadedRecently(Date.now())) throw error
      console.debug('FerroSpot: a page chunk failed to load, reloading once', error)
      reload()
      return new Promise<T>(() => {})
    })
}

/** How each browser says a lazy chunk didn't load (Chromium, Firefox,
 * Safari, and Vite's preload helper): the error screen words it as a
 * download problem, not a bug (#108). */
const CHUNK_ERROR =
  /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i

export const isChunkError = (error: unknown): boolean => error instanceof Error && CHUNK_ERROR.test(error.message)

/** `React.lazy` for a page chunk, reloading once if the chunk is gone. */
export const lazyPage: typeof lazy = (load) => lazy(reloadOnce(load))
