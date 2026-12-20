// Lazy chunks that are gone (#364). After an update, or right after a demo
// deploy, a chunk URL can come back as index.html instead of JavaScript.
// The duck is left out quietly; a page chunk reloads the page once, and only
// a chunk that is still broken after that shows the error screen.
import { expect, test, type Page, type Route } from '@playwright/test'
import { plainLanguageProblems } from '../src/plain-language.ts'
import { issue, TARGETS } from './targets.ts'

/** What Cloudflare Pages answers for a missing asset: its index.html. */
const asHtml = (route: Route) =>
  route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>FerroSpot</title>' })

/** Counts full page loads (a reload is one more). */
function countLoads(page: Page) {
  const loads = { n: 0 }
  page.on('load', () => loads.n++)
  return loads
}

test.describe('missing chunks', { annotation: issue(364) }, () => {
  test('a duck chunk that comes back as HTML leaves the page alone', async ({ page }) => {
    const drawErrors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error' && m.text().includes('page failed to draw')) drawErrors.push(m.text())
    })
    let asked = 0
    await page.route('**/assets/Duck-*.js', (route) => (asked++, asHtml(route)))
    const loads = countLoads(page)
    await page.goto(`${TARGETS.sim}/about?duck=now`)
    await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible()
    await expect.poll(() => asked, { timeout: 15_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(2_000)
    await expect(page.getByTestId('crash')).toHaveCount(0)
    await expect(page.getByTestId('duck')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible()
    // The duck never reloads the page.
    expect(loads.n).toBe(1)
    expect(drawErrors).toEqual([])
  })

  test('a recorded quack that comes back as HTML falls back to the synthesis (#369)', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __synth: number; AudioContext: typeof AudioContext }
      w.__synth = 0
      const Real = w.AudioContext
      w.AudioContext = class extends Real {
        override createOscillator() {
          w.__synth++
          return super.createOscillator()
        }
      }
    })
    let asked = 0
    await page.route('**/assets/quack-*.mp3', (route) => (asked++, asHtml(route)))
    await page.goto(`${TARGETS.sim}/about?duck=now`)
    const duck = page.getByTestId('duck')
    await expect(duck).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => asked).toBe(1)
    await duck.click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __synth: number }).__synth)).toBeGreaterThan(0)
    await expect(page.getByTestId('crash')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible()
  })

  test('a page chunk gone after an update reloads the page once and the page shows', async ({ page }) => {
    // The first page (the old build) gets HTML for the chunk, the preload
    // and the import alike; the reloaded page (the new build) gets the chunk.
    let documents = 0
    page.on('request', (r) => void (r.isNavigationRequest() && documents++))
    await page.route('**/assets/About-*.js', (route) => (documents < 2 ? asHtml(route) : route.continue()))
    const loads = countLoads(page)
    await page.goto(`${TARGETS.sim}/about`)
    await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('crash')).toHaveCount(0)
    // The heading can draw before the reloaded page's `load` event.
    await expect.poll(() => loads.n).toBe(2)
    expect(documents).toBe(2)
  })

  test('a page chunk still broken after the reload shows the error screen, with no reload loop', async ({ page }) => {
    await page.route('**/assets/About-*.js', asHtml)
    const loads = countLoads(page)
    await page.goto(`${TARGETS.sim}/about`)
    // Worded as a download problem with a next step, not as a bug (#108).
    await expect(page.getByRole('heading', { name: "Part of this page didn't load" })).toBeVisible({ timeout: 15_000 })
    const text = (await page.getByTestId('crash').textContent()) ?? ''
    expect(plainLanguageProblems({ text }, { problem: true })).toEqual([])
    await page.waitForTimeout(2_000)
    expect(loads.n).toBe(2)
  })
})
