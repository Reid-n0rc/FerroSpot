// Browser-side helpers: emulate the viewing device, record what the page did,
// and wait for a route. Exercised by the end-to-end suite itself; the pure
// calculations live in metrics.ts with unit tests.
import { expect, test, type CDPSession, type Page } from '@playwright/test'
import { BUDGETS } from '../budgets.ts'
import { plannedNote, type Route } from '../routes.ts'
import type { LongTask } from './metrics.ts'

/** Slow the browser down to a low-end phone on weak Wi-Fi (not the Pi: it is headless). */
export async function emulatePhone(page: Page, opts: { network?: boolean } = {}): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: BUDGETS.device.cpuThrottle })
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  if (opts.network !== false) {
    const n = BUDGETS.device.network
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: n.latencyMs,
      downloadThroughput: n.downloadBytesPerSecond,
      uploadThroughput: n.uploadBytesPerSecond,
    })
  }
  return cdp
}

/** Bytes received over the wire (headers and compressed bodies) for every
 * request that finished. The live feed stays open, so it is not counted. */
export function countTransferredBytes(cdp: CDPSession): () => number {
  let total = 0
  cdp.on('Network.loadingFinished', (e) => {
    total += e.encodedDataLength
  })
  return () => total
}

export interface PageRecord {
  fcp: number
  lcp: number
  domContentLoaded: number
  longTasks: LongTask[]
  now: number
}

/** Start recording paint timings and long tasks before the page's own scripts run. */
export async function recordTimings(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __ux: { lcp: number; longTasks: LongTask[] } }
    w.__ux = { lcp: 0, longTasks: [] }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__ux.lcp = e.startTime
    }).observe({ type: 'largest-contentful-paint', buffered: true })
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        w.__ux.longTasks.push({ startTime: e.startTime, duration: e.duration })
      }
    }).observe({ type: 'longtask', buffered: true })
  })
}

export async function readTimings(page: Page): Promise<PageRecord> {
  return page.evaluate(() => {
    const w = window as unknown as { __ux: { lcp: number; longTasks: LongTask[] } }
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
    return {
      fcp,
      lcp: w.__ux.lcp,
      domContentLoaded: nav.domContentLoadedEventEnd,
      longTasks: w.__ux.longTasks,
      now: performance.now(),
    }
  })
}

/**
 * Open `route` on `base` and wait for its heading (see `expectRoute`). Until
 * #73 lands, the server sends a deep link to a path without a file extension
 * as a download, not as the app; that counts as "not built" for a planned
 * route and fails any other.
 */
export async function openRoute(page: Page, base: string, route: Route, timeout = 15_000) {
  try {
    await page.goto(base + route.path, { waitUntil: 'load' })
  } catch (err) {
    if (err instanceof Error && /Download is starting/.test(err.message)) {
      test.skip(!!route.planned, `${plannedNote(route)}; the server sends it as a download (#73)`)
    }
    throw err
  }
  await expectRoute(page, route, timeout)
}

/**
 * Wait until `route` shows its heading. A route that is not built yet is
 * skipped with a note when it is `planned`, and fails otherwise.
 */
export async function expectRoute(page: Page, route: Route, timeout = 15_000) {
  const h1 = page.getByRole('heading', { level: 1 }).first()
  await expect(h1).toBeVisible({ timeout })
  const text = (await h1.textContent())?.trim() ?? ''
  if (!route.heading.test(text)) {
    test.skip(!!route.planned, plannedNote(route))
    expect(text, `heading of ${route.path}`).toMatch(route.heading)
  }
}

/** Wait until the live feed has put at least `n` calls on the dashboard. */
export async function waitForCalls(page: Page, n = 3, timeout = 60_000) {
  await expect(page.locator('[data-testid="last-heard"] tbody tr')).not.toHaveCount(0, { timeout })
  await expect
    .poll(() => page.locator('[data-testid="last-heard"] tbody tr').count(), { timeout })
    .toBeGreaterThanOrEqual(n)
}

/** Record a number on the test so it shows in the HTML and JSON reports. */
export function report(name: string, value: number | string, unit = '') {
  const v = typeof value === 'number' ? Math.round(value) : value
  test.info().annotations.push({ type: 'metric', description: `${name}: ${v}${unit}` })
}
