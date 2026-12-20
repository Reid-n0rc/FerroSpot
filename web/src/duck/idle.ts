// After the page has settled, so the duck never competes with the first load.

/** Runs `fn` when the browser is idle (or soon, without requestIdleCallback). */
export function whenIdle(fn: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(fn, { timeout: 10_000 })
    return () => window.cancelIdleCallback(id)
  }
  const id = setTimeout(fn, 2_000)
  return () => clearTimeout(id)
}