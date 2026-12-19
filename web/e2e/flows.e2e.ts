// Key user flows, end to end against the real image. A flow today's UI cannot
// do is `test.fixme` with its issue (gaps.ts); the body says what passing means.
import { expect, test } from '@playwright/test'
import { plainLanguageProblems } from '../src/plain-language.ts'
import { BUDGETS } from './budgets.ts'
import { GAPS } from './gaps.ts'
import {
  ACTIVITY_ROWS,
  CALL_ROWS,
  expectRoute,
  openRoute,
  waitForActivity,
  waitForCalls,
  waitForRouteData,
} from './lib/browser.ts'
import { startProxy } from './lib/proxy.ts'
import { OLD_PATHS, ROUTES } from './routes.ts'
import { hostPort, issue, TARGETS } from './targets.ts'

test.describe('first start with no config', () => {
  test('the dashboard loads and reports that nothing is configured', async ({ page }) => {
    await page.goto(TARGETS.fresh)
    await expect(page.getByTestId('config')).toContainText(/not configured/i)
  })

  test.fixme(
    'says what to do next, with a way to do it from this device',
    { annotation: issue(GAPS.firstStart) },
    async ({ page }) => {
      await page.goto(TARGETS.fresh)
      // A prominent call to action, not a row in a folded card.
      const cta = page.getByRole('link', { name: /set up|get started|configure/i }).or(
        page.getByRole('button', { name: /set up|get started|configure/i }),
      )
      await expect(cta.first()).toBeVisible()
      await expect(cta.first()).toBeInViewport()
    },
  )
})

test.describe('applying a config', () => {
  test.fixme(
    'shows progress and then the result',
    { annotation: issue(GAPS.configEditor) },
    async ({ page }) => {
      await page.goto(`${TARGETS.journey}/settings`)
      await page.getByRole('button', { name: /apply/i }).click()
      await expect(page.getByRole('status')).toContainText(/applying|restarting/i)
      await expect(page.getByRole('status')).toContainText(/applied|done|running/i, {
        timeout: 30_000,
      })
    },
  )
})

test.describe('invalid config', () => {
  test('the dashboard flags the config as invalid', async ({ page }) => {
    await page.goto(TARGETS.invalid)
    await expect(page.getByTestId('config')).toContainText(/invalid/i)
  })

  test('shows the line and column of the mistake and how to fix it', async ({ page }) => {
    await page.goto(TARGETS.invalid)
    const row = page.getByTestId('config')
    await expect(row).toContainText(/line \d+, column \d+/i)
    const text = (await row.textContent()) ?? ''
    expect(plainLanguageProblems({ text: 'Invalid', detail: text }, { problem: true })).toEqual([])
  })
})

test.describe('lost connection to the Pi', () => {
  test('the dashboard recovers on its own when the Pi is back', async ({ page }) => {
    const proxy = await startProxy(hostPort(TARGETS.sim))
    try {
      await page.goto(`http://127.0.0.1:${proxy.port}/`)
      await waitForCalls(page, 1)
      await expect(page.getByTestId('feed')).toContainText('Live')
      proxy.cut()
      await expect(page.getByTestId('feed')).not.toContainText('Live', { timeout: 15_000 })
      const rowsBefore = await page.locator(`${CALL_ROWS}:first-child`).textContent()
      proxy.restore()
      await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })
      await expect(page.getByTestId('system-summary')).toContainText('All OK')
      // New calls flow again.
      await expect(page.locator(`${CALL_ROWS}:first-child`)).not.toHaveText(rowsBefore ?? '', {
        timeout: 30_000,
      })
    } finally {
      await proxy.close()
    }
  })

  test('shows a clear banner at the top of the page while the Pi is unreachable', async ({
    page,
  }) => {
    const proxy = await startProxy(hostPort(TARGETS.sim))
    try {
      await page.goto(`http://127.0.0.1:${proxy.port}/`)
      await waitForCalls(page, 1)
      const banner = page.getByRole('alert').filter({ hasText: /lost contact/i })
      await expect(banner).toHaveCount(0)
      proxy.cut()
      await expect(banner).toBeVisible({ timeout: 10_000 })
      await expect(banner).toBeInViewport()
      const text = (await banner.textContent()) ?? ''
      expect(plainLanguageProblems({ text }, { problem: true })).toEqual([])
      // The live cards say their values are old, and the status bar agrees.
      await expect(page.getByTestId('not-live').first()).toBeVisible()
      await expect(page.getByTestId('sb-live')).toContainText(/offline/i)
      // "Try now" is there for the impatient; it must not break anything.
      await banner.getByRole('button', { name: 'Try now' }).click()
      proxy.restore()
      await expect(banner).toBeHidden({ timeout: 30_000 })
      await expect(page.getByTestId('not-live')).toHaveCount(0)
      await expect(page.getByTestId('connection-status')).toHaveText(/back in contact/i)
    } finally {
      await proxy.close()
    }
  })
})

test.describe('Activity page', () => {
  test('a search is kept in the address, survives a reload and clears', async ({ page }) => {
    await page.goto(`${TARGETS.sim}/activity`)
    await waitForActivity(page, 3)
    await page.getByLabel('Callsign or DMR ID').fill('ZZ9ZZZ')
    await expect(page).toHaveURL(/[?&]call=ZZ9ZZZ(&|$)/)
    await expect(page.getByText('No calls match these filters.')).toBeVisible()
    await expect(page.locator(ACTIVITY_ROWS)).toHaveCount(0)
    // A bookmark or reload opens the same search.
    await page.reload()
    await expect(page.getByLabel('Callsign or DMR ID')).toHaveValue('ZZ9ZZZ')
    await page.getByRole('button', { name: 'Clear filters' }).first().click()
    await expect(page).toHaveURL(`${TARGETS.sim}/activity`)
    await waitForActivity(page, 1)
  })

  test('a call opened there can filter the list to its caller', async ({ page }) => {
    await page.goto(`${TARGETS.sim}/activity`)
    await waitForActivity(page, 3)
    await page.locator(`${ACTIVITY_ROWS} button`).first().click()
    const sheet = page.getByRole('dialog')
    const from = (await sheet.locator('.callsign').first().textContent())?.trim() ?? ''
    expect(from, 'the sheet names the caller').not.toBe('')
    await sheet.getByRole('button', { name: /^Show calls from/ }).click()
    await expect(sheet).toBeHidden()
    await expect(page.getByLabel('Callsign or DMR ID')).toHaveValue(from)
    // The count may add how many short key-ups the noise filter hides (#178).
    await expect(page.getByTestId('activity-count')).toHaveText(
      /^Showing \d+ of \d+ calls?(, \d+ short key-ups? hidden)?$/,
    )
  })
})

test.describe('old bookmarks', () => {
  for (const { from, to } of OLD_PATHS) {
    test(`${from} opens ${to}`, async ({ page }) => {
      await page.goto(TARGETS.sim + from)
      await expect(page).toHaveURL(TARGETS.sim + to)
      const route = ROUTES.find((r) => r.path === to)
      expect(route, `${to} is a route`).toBeDefined()
      if (route) await expectRoute(page, route)
    })
  }
})

test.describe(`${BUDGETS.device.narrowWidthPx} px wide phone`, () => {
  test.use({ viewport: { width: BUDGETS.device.narrowWidthPx, height: 740 } })
  for (const route of ROUTES) {
    test(`${route.name} (${route.path}) does not scroll sideways`, async ({ page }) => {
      await openRoute(page, TARGETS.sim, route)
      await waitForRouteData(page, route)
      const { scroll, width } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        width: document.documentElement.clientWidth,
      }))
      expect(scroll, `page width ${scroll} px in a ${width} px window`).toBeLessThanOrEqual(width)
    })
  }
})
