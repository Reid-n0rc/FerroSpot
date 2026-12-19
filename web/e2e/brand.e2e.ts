// The large mark on the sign-in page and the About page (#259), at desktop
// and phone size in both themes: the lockup loads from the hotspot itself,
// follows the theme, keeps the large mark at 64 px or more, and on a phone
// leaves the sign-in form above the fold. /about shows the build, runs the
// update check (any answer: CI may not reach GitHub) and lists the notices.
import { expect, test, type Page } from '@playwright/test'
import { issue, TARGETS } from './targets.ts'

const SIZES = [
  { name: 'desktop', viewport: { width: 1280, height: 800 } },
  { name: 'phone', viewport: { width: 360, height: 640 } },
] as const
const THEMES = ['light', 'dark'] as const

/** The lockup image: loaded, from 'self', in the theme's file. */
async function checkLockup(page: Page, scope: string, theme: 'light' | 'dark') {
  const img = page.locator(`${scope} img`).first()
  await expect(img).toBeVisible()
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true)
  const src = await img.evaluate((i: HTMLImageElement) => i.currentSrc)
  expect(new URL(src).origin).toBe(new URL(page.url()).origin)
  expect(src.endsWith('-dark.svg')).toBe(theme === 'dark')
  return img
}

for (const size of SIZES) {
  for (const theme of THEMES) {
    test.describe(`${size.name}, ${theme}`, () => {
      test.use({ viewport: size.viewport, colorScheme: theme })

      test.describe('signed out', () => {
        test.use({ storageState: { cookies: [], origins: [] } })

        test('the sign-in page shows the large mark above the form', { annotation: issue(259) }, async ({ page }) => {
          // The dashboard is open to anyone (decision 51): the sign-in page is a page of its own.
          await page.goto(`${TARGETS.sim}/login`)
          await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
          const img = await checkLockup(page, '.auth-lockup', theme)
          const src = await img.evaluate((i: HTMLImageElement) => i.currentSrc)
          expect(src).toContain(size.name === 'phone' ? 'lockup-stacked' : 'lockup-tagline')
          // The radio is the full height of the tagline lockup and about 70 %
          // of the stacked one: either way at least the 64 px of the large mark.
          const box = (await img.boundingBox())!
          expect(box.height * (size.name === 'phone' ? 0.7 : 1)).toBeGreaterThanOrEqual(64)
          // The whole form fits without scrolling, at 360 x 640 too.
          const button = (await page.getByRole('button', { name: 'Sign in' }).boundingBox())!
          expect(button.y + button.height).toBeLessThanOrEqual(size.viewport.height)
        })
      })

      test('About shows the lockup, the build and the update check', { annotation: issue(259) }, async ({ page }) => {
        await page.goto(`${TARGETS.sim}/about`)
        await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible()
        const img = await checkLockup(page, '.about-lockup', theme)
        expect((await img.boundingBox())!.height).toBeGreaterThanOrEqual(64)
        await expect(page.getByTestId('about-version')).toContainText('FerroSpot')
        await page.getByRole('button', { name: 'Check for updates' }).click()
        await expect(page.getByTestId('update-status')).toHaveText(/Up to date|Update available|The check failed/, {
          timeout: 60_000,
        })
        await expect(page.getByRole('link', { name: /Source code on GitHub/ })).toBeVisible()
      })
    })
  }
}

test('Attributions lists the components and both package lists', { annotation: issue(259) }, async ({ page }) => {
  await page.goto(`${TARGETS.sim}/about`)
  await page.getByRole('link', { name: 'Attributions' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Attributions' })).toBeVisible()
  await expect(page.getByText('WPSD Nextion screens')).toBeVisible()
  await expect(page.getByText(/packages, listed by package-lock\.json/)).toBeVisible()
  await expect(page.getByText(/packages, listed by cargo-about/)).toBeVisible()
})
