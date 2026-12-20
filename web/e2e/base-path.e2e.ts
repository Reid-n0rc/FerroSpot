// The app behind a reverse proxy under a sub-path (#205 part B, decision 73):
// the simulator at /ferrospot behind Caddy (scripts/ux-test.sh), one build
// with no rebuild. A subset of the suite's flows, prefixed: the dashboard
// and its live stream, navigation and lazy pages, a deep link, sign-in, and
// a proxy that strips its own prefix in front of that.
import { expect, test, type Page } from '@playwright/test'
import { PASSWORD } from './auth.ts'
import { waitForActivity, waitForCalls } from './lib/browser.ts'
import { issue, PROXIED_EDGE, TARGETS } from './targets.ts'

const BASE = TARGETS.proxied
const ANNOTATION = issue(205)

/** Every same-host request the page makes, to check none leaves the prefix. */
function recordPaths(page: Page, base: string): string[] {
  const origin = new URL(base).origin
  const paths: string[] = []
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.origin === origin) paths.push(u.pathname)
  })
  return paths
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' })

test('the dashboard loads under the sub-path and updates live', { annotation: ANNOTATION }, async ({ page }) => {
  const paths = recordPaths(page, BASE)
  await page.goto(`${BASE}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible()
  await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })
  // Live: calls arrive over the stream through the proxy.
  await waitForCalls(page, 3)
  await expect(page.locator('meta[name="ferrospot-base"]')).toHaveAttribute('content', '/ferrospot/')
  const prefix = new URL(BASE).pathname
  expect(paths.length).toBeGreaterThan(0)
  for (const p of paths) expect(p, 'every request stays under the prefix').toMatch(new RegExp(`^${prefix}/`))
})

test('navigation, lazy pages and a deep link keep the prefix', { annotation: ANNOTATION }, async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}/`)
  await nav(page).getByRole('link', { name: 'Activity' }).click()
  await expect(page).toHaveURL(`${BASE}/activity`)
  await waitForActivity(page, 1)
  // Settings and About are lazy chunks (#365): they load under the prefix.
  await nav(page).getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(`${BASE}/settings`)
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await page.goto(`${BASE}/about`)
  await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible()
  // The brand lockup (an image from public/) loads under the prefix.
  const lockup = page.locator('img[src*="brand/ferrospot-lockup"]').first()
  await expect(lockup).toHaveAttribute('src', /^\/ferrospot\/brand\//)
  expect(await lockup.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  // A reload of a deep link is the app again.
  await page.goto(`${BASE}/activity`)
  await waitForActivity(page, 1)
  await page.reload()
  await waitForActivity(page, 1)
  expect(errors).toEqual([])
})

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('signs in and out under the sub-path', { annotation: ANNOTATION }, async ({ page, context }) => {
    await page.goto(`${BASE}/login`)
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    await page.getByLabel('Password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(`${BASE}/`)
    await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })
    const session = (await context.cookies()).find((c) => c.name === 'fsp_session')
    expect(session?.path, 'the cookie is scoped to the prefix').toBe('/ferrospot')
    await page.getByTestId('sign-out').click()
    await expect(page.getByTestId('sign-in')).toBeVisible()
  })
})

test('outside the prefix there is nothing, and the bare prefix gets its slash', { annotation: ANNOTATION }, async ({ request }) => {
  const origin = new URL(BASE).origin
  expect((await request.get(`${origin}/api/v1/health`)).status()).toBe(404)
  const bare = await request.get(BASE, { maxRedirects: 0 })
  expect(bare.status()).toBe(307)
  expect(bare.headers()['location']).toBe('/ferrospot/')
})

test('a proxy that strips its own prefix in front works too', { annotation: ANNOTATION }, async ({ page }) => {
  const paths = recordPaths(page, PROXIED_EDGE)
  await page.goto(`${PROXIED_EDGE}/`)
  await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })
  await waitForCalls(page, 1)
  await expect(page.locator('meta[name="ferrospot-base"]')).toHaveAttribute('content', '/edge/ferrospot/')
  for (const p of paths) expect(p).toMatch(/^\/edge\/ferrospot\//)
})
