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
          // The dashboard is open to anyone (decision 53): the sign-in page is a page of its own.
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
        await expect(page.getByTestId('update-status')).toHaveText(/Up to date|Update available|The update check didn't get an answer/, {
          timeout: 60_000,
        })
        await expect(page.getByRole('link', { name: /Source code on GitHub/ })).toBeVisible()
      })
    })
  }
}

// The lockup sits on the About column's centre line, the column is centred in
// the main area, and nothing scrolls sideways (#271): wide desktops, a
// tablet and a phone, both themes, the sidebar expanded and collapsed.
const WIDE = [
  { width: 1280, height: 800 },
  { width: 1600, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 820, height: 1180 },
  { width: 360, height: 640 },
] as const

for (const viewport of WIDE) {
  for (const theme of THEMES) {
    for (const collapsed of [false, true]) {
      // The sidebar collapses only at 1024 px and up; below that it is the
      // icon rail or the tab bar either way.
      if (collapsed && viewport.width < 1024) continue
      const nav = viewport.width < 1024 ? 'rail or tab bar' : collapsed ? 'sidebar collapsed' : 'sidebar expanded'
      const name = `${viewport.width} px, ${theme}, ${nav}`
      test.describe(name, () => {
        test.use({ viewport, colorScheme: theme })

        test('About centres the lockup on its column, nothing overflows', { annotation: issue(271) }, async ({ page }) => {
          if (collapsed) await page.addInitScript(() => localStorage.setItem('ferrospot.sidebar', 'collapsed'))
          await page.goto(`${TARGETS.sim}/about`)
          await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible()
          const img = await checkLockup(page, '.about-lockup', theme)
          const centre = (b: { x: number; width: number }) => b.x + b.width / 2
          const lockup = (await img.boundingBox())!
          const column = (await page.getByTestId('page-about').boundingBox())!
          const main = (await page.locator('main').boundingBox())!
          expect(Math.abs(centre(lockup) - centre(column))).toBeLessThanOrEqual(2)
          expect(Math.abs(centre(column) - centre(main))).toBeLessThanOrEqual(2)
          const sideways = await page.evaluate(() => {
            const doc = document.documentElement
            const main = document.querySelector('main')!
            // The status bar's groups and pills end inside the bar (the
            // now-playing text may ellipsise inside its own box: not checked).
            const bar = document.querySelector('.status-bar')!.getBoundingClientRect()
            const cut = [...document.querySelectorAll('.status-bar > *, .status-bar .pill')]
              .filter((e) => !e.closest('.sb-now') || e.classList.contains('sb-now'))
              .filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > bar.right + 1)
              .map((e) => e.outerHTML.slice(0, 80))
            return {
              page: doc.scrollWidth - doc.clientWidth,
              main: main.scrollWidth - main.clientWidth,
              cut,
            }
          })
          expect(sideways).toEqual({ page: 0, main: 0, cut: [] })
        })
      })
    }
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
