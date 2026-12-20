// A page chunk deleted by an update reloads the page once, never in a loop.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lazyPage, RELOAD_GUARD_MS, RELOAD_KEY, reloadOnce } from './chunk.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  window.sessionStorage.clear()
})

const stale = new TypeError('Failed to fetch dynamically imported module: /assets/About-old.js')
const settled = (p: Promise<unknown>) =>
  Promise.race([p.then(() => 'resolved', () => 'rejected'), new Promise((r) => setTimeout(() => r('pending'), 20))])

describe('reloadOnce', () => {
  it('passes a loaded chunk through', async () => {
    const reload = vi.fn()
    await expect(reloadOnce(() => Promise.resolve(42), reload)()).resolves.toBe(42)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads once for a missing chunk and keeps the page waiting meanwhile', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    const reload = vi.fn()
    const load = reloadOnce(() => Promise.reject(stale), reload)
    expect(await settled(load())).toBe('pending')
    expect(reload).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(RELOAD_KEY)).not.toBeNull()
  })

  it('fails to the error boundary if it fails again right after the reload', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    const reload = vi.fn()
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
    await expect(reloadOnce(() => Promise.reject(stale), reload)()).rejects.toBe(stale)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads again for a later update, once the guard has passed', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    const reload = vi.fn()
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now() - RELOAD_GUARD_MS))
    expect(await settled(reloadOnce(() => Promise.reject(stale), reload)())).toBe('pending')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('never reloads without session storage (no loop guard)', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const reload = vi.fn()
    await expect(reloadOnce(() => Promise.reject(stale), reload)()).rejects.toBe(stale)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads the page by default', async () => {
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    try {
      expect(await settled(reloadOnce(() => Promise.reject(stale))())).toBe('pending')
      expect(reload).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('lazyPage', () => {
  it('is a lazy component', () => {
    const Page = lazyPage(() => Promise.resolve({ default: () => null }))
    expect(Page.$$typeof).toBe(Symbol.for('react.lazy'))
  })
})
