// Signing in and out in the browser (#10), and the anonymous read-only view
// (#228, decision 53). The other tests start signed in (global-setup.ts);
// these start without the cookie, as a new device does.
import { expect, test } from '@playwright/test'
import { PASSWORD } from './auth.ts'
import { issue, TARGETS } from './targets.ts'

test.use({ storageState: { cookies: [], origins: [] } })

test('a new device signs in, sees the dashboard, and signs out', { annotation: issue(10) }, async ({
  page,
}) => {
  await page.goto(`${TARGETS.sim}/login`)
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.getByLabel('Password').fill('not the password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('Wrong user name or password. Check both, then try again.')

  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(`${TARGETS.sim}/`)
  await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })
  await expect(page.getByTestId('sign-in')).toHaveCount(0)

  // A reload keeps the session (HttpOnly cookie).
  await page.reload()
  await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })

  // Signed out, the dashboard stays, read-only (the anonymous view is on).
  await page.getByTestId('sign-out').click()
  await expect(page.getByTestId('sign-in')).toBeVisible()
  await expect(page.getByTestId('sign-out')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('sign-in')).toBeVisible()
})

test(
  'anyone sees the dashboard read-only, and signs in for settings and back',
  { annotation: issue(228) },
  async ({ page }) => {
    await page.goto(TARGETS.sim)
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible()
    await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })
    // Read-only: a sign-in offer, nobody to sign out, no Configuration row.
    await expect(page.getByTestId('sign-in')).toBeVisible()
    await expect(page.getByTestId('sign-out')).toHaveCount(0)
    // The System health card may be folded (decision 48): its rows are there.
    await expect(page.getByTestId('health')).toBeAttached()
    await expect(page.getByTestId('config')).toHaveCount(0)

    // The API agrees: reads of the dashboard yes, the config and changes no.
    const api = page.request
    expect((await api.get(`${TARGETS.sim}/api/v1/status`)).status()).toBe(200)
    for (const path of ['/api/v1/config', '/api/v1/config/status', '/api/v1/auth/settings']) {
      expect((await api.get(`${TARGETS.sim}${path}`)).status(), path).toBe(401)
    }
    const put = await api.put(`${TARGETS.sim}/api/v1/config`, {
      data: '[station]\n',
      headers: { 'Content-Type': 'application/toml' },
    })
    expect(put.status()).toBe(401)

    // Settings: to the sign-in page with the way back, then back.
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click()
    await expect(page).toHaveURL(`${TARGETS.sim}/login?next=%2Fsettings`)
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to the dashboard' })).toBeVisible()
    await page.getByLabel('Password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(`${TARGETS.sim}/settings`)
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
    await expect(page.getByTestId('sign-out')).toBeVisible()
    await expect(page.getByTestId('sign-in')).toHaveCount(0)
  },
)
