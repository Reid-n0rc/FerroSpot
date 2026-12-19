// Signing in and out in the browser (#10). The other tests start signed in
// (global-setup.ts); this one starts without the cookie, as a new device does.
import { expect, test } from '@playwright/test'
import { PASSWORD } from './auth.ts'
import { issue, TARGETS } from './targets.ts'

test.use({ storageState: { cookies: [], origins: [] } })

test('a new device signs in, sees the dashboard, and signs out', { annotation: issue(10) }, async ({
  page,
}) => {
  await page.goto(TARGETS.sim)
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.getByLabel('Password').fill('not the password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('Wrong user name or password.')

  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })

  // A reload keeps the session (HttpOnly cookie).
  await page.reload()
  await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })

  await page.getByTestId('sign-out').click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
})
