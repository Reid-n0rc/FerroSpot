// Dashboard layouts follow the account (#296 part A): a layout changed in
// one browser shows in another signed in as the same user, and the hotspot
// keeps it, while an anonymous viewer keeps theirs in their own browser.
import { expect, test, type Page } from '@playwright/test'
import { AUTH_STATE, resetLayout } from './auth.ts'
import { issue, TARGETS } from './targets.ts'

const titles = (page: Page) => page.locator('.grid > .card-slot h2').allTextContents()

async function openDashboard(page: Page) {
  await page.goto(`${TARGETS.sim}/`)
  await expect(page.getByRole('region', { name: 'Now' })).toBeVisible()
}

test.use({ viewport: { width: 1280, height: 800 } })
test.beforeEach(({ request }) => resetLayout(request, TARGETS.sim))
test.afterEach(({ request }) => resetLayout(request, TARGETS.sim))

test('a layout saved in one browser shows in another for the same user', { annotation: issue(296) }, async ({
  browser,
  page,
}) => {
  await openDashboard(page)
  await page.getByRole('button', { name: 'Edit layout' }).click()
  // Saved on the hotspot about a second after the last change.
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/me/layout') && r.request().method() === 'PUT' && r.status() === 204,
  )
  await page.getByRole('button', { name: 'Move Activity up' }).click()
  await page.getByRole('button', { name: 'Hide Radio' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await saved
  const expected = ['Activity', 'Now', 'Modes', 'Networks', 'Services', 'System health']
  expect(await titles(page)).toEqual(expected)

  // A second browser: same account, nothing in its storage.
  const other = await browser.newContext({ storageState: AUTH_STATE, viewport: { width: 1280, height: 800 } })
  const second = await other.newPage()
  await openDashboard(second)
  await expect.poll(() => titles(second)).toEqual(expected)
  // It came from the hotspot, and this browser keeps a copy for next time.
  const stored = await second.evaluate(() => localStorage.getItem('ferrospot.dashboard.layout.desktop'))
  expect(JSON.parse(stored!)).toMatchObject({ hidden: ['radio'] })
  await other.close()

  // Someone without an account keeps the built-in layout.
  const anon = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 800 } })
  const viewer = await anon.newPage()
  await openDashboard(viewer)
  await expect(viewer.getByTestId('sign-in')).toBeVisible()
  expect(await titles(viewer)).toEqual(['Now', 'Activity', 'Radio', 'Modes', 'Networks', 'Services', 'System health'])
  await anon.close()
})
