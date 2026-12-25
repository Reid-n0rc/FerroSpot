// Settings → Host files as rows (#740, fs-ux's UI criteria section A): what
// needs a real browser. A row opened from the keyboard or by a link that
// names it, the layout on a phone and at 320 px, no animation, and an axe
// pass in both themes closed and open; the rows, their order and their text
// are in Settings.test.tsx. Nothing is applied: only the page is looked at. The
// System report is answered here, so the rows' text doesn't depend on what
// the instance under test has downloaded.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { issue, TARGETS } from './targets.ts'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const URL = `${TARGETS.sim}/settings/hostfiles`

async function axeClean(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: { 'target-size': { enabled: true } } })
    .withTags(WCAG)
    .include('.cfg-content')
    .analyze()
  expect(violations.map((v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
}

/** Answer the System report's host-file lines: one list checked, one that
 * came with FerroSpot, the rest unknown. */
async function report(page: Page) {
  const s = Math.floor(Date.now() / 1000)
  await page.route('**/api/v1/system', (route) =>
    route.fulfill({
      json: {
        services: [],
        resources: { uptime_secs: 60, budgets: { rss_bytes: 1, container_bytes: 1, idle_cpu_percent: 5 } },
        hostfiles: [
          { file: 'dmr_ids', source: 'download', url: 'https://radioid.net/static/user.csv', checked: s - 3 * 3600, entries: 312407, last_ok: true },
          { file: 'ysf_hosts', source: 'image', fetched: s - 4 * 86_400, entries: 1412 },
        ],
      },
    }),
  )
}

async function open(page: Page, hash = '') {
  await report(page)
  await page.goto(URL + hash)
  await expect(page.getByTestId('hostfiles-row-dmr-ids')).toContainText('312,407 entries')
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test('a row opens and closes from the keyboard, and Tab walks it in reading order', { annotation: issue(740) }, async ({ page }) => {
  await open(page)
  const header = page.getByRole('button', { name: /^Talkgroup names/ })
  await header.focus()
  const ring = await header.evaluate((b) => getComputedStyle(b).outlineStyle)
  expect(ring).not.toBe('none')
  await page.keyboard.press('Enter')
  await expect(header).toHaveAttribute('aria-expanded', 'true')
  const body = page.getByRole('group', { name: 'Talkgroup names' })
  await expect(body.getByRole('switch', { name: 'Download talkgroup names' })).toBeVisible()
  // The (i), the switch, the URL, then the next row's header (a row with
  // nothing to open has no stop).
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'About Download talkgroup names' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(body.getByRole('switch', { name: 'Download talkgroup names' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(body.getByRole('textbox', { name: 'Download the talkgroup names from' })).toBeFocused()
  // Back on the header, Space closes it again.
  await header.focus()
  await page.keyboard.press(' ')
  await expect(header).toHaveAttribute('aria-expanded', 'false')
  await expect(body).toBeHidden()
})

test('a link that names a row opens it under the status bar with the focus on its header', { annotation: issue(740) }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, '#talkgroups')
  const header = page.getByRole('button', { name: /^Talkgroup names/ })
  await expect(header).toHaveAttribute('aria-expanded', 'true')
  await expect(header).toBeFocused()
  await expect(page.getByRole('button', { name: /^DMR IDs/ })).toHaveAttribute('aria-expanded', 'false')
  // Clear of the sticky status bar (WCAG 2.4.11).
  const bar = await page.locator('header').first().boundingBox()
  const box = await header.boundingBox()
  expect(box!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height)
  await expect(header).toBeInViewport()
})

test('on a phone the name has the first line and the rest the second, with 44 px targets', { annotation: issue(740) }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  const row = page.getByTestId('hostfiles-row-dmr-ids')
  const name = await row.locator('.hf-name').boundingBox()
  const meta = await row.locator('.hf-meta').boundingBox()
  expect(meta!.y).toBeGreaterThanOrEqual(name!.y + name!.height - 1)
  for (const header of await page.getByTestId('hostfiles-rows').getByRole('button').all()) {
    expect((await header.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  expect(await noSidewaysScroll(page)).toBe(true)
  // Open, the fields take the full width and still nothing scrolls sideways.
  await page.getByRole('button', { name: /^DMR IDs/ }).click()
  await expect(page.getByRole('switch', { name: 'Download the DMR ID database' })).toBeVisible()
  expect(await noSidewaysScroll(page)).toBe(true)
})

test('at 320 px the rows reflow, closed and open', { annotation: issue(740) }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await open(page)
  expect(await noSidewaysScroll(page)).toBe(true)
  await page.getByRole('button', { name: /^Talkgroup names/ }).click()
  await expect(page.getByRole('switch', { name: 'Download talkgroup names' })).toBeVisible()
  expect(await noSidewaysScroll(page)).toBe(true)
})

test('rows open without animation', { annotation: issue(740) }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  const header = page.getByRole('button', { name: /^DMR IDs/ })
  await header.click()
  const moving = await page.getByTestId('hostfiles-row-dmr-ids').evaluate((row) =>
    [row, ...row.querySelectorAll('.hf-head, .hf-head button, .hf-head svg, .hf-body')].filter((el) => {
      const s = getComputedStyle(el)
      return s.animationName !== 'none' || s.transitionDuration.split(',').some((d) => parseFloat(d) > 0)
    }).length,
  )
  expect(moving).toBe(0)
})

for (const scheme of ['light', 'dark'] as const) {
  test(`no axe findings with the rows closed and one open (${scheme})`, { annotation: issue(740) }, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await open(page)
    await axeClean(page)
    await page.getByRole('button', { name: /^Talkgroup names/ }).click()
    await expect(page.getByRole('switch', { name: 'Download talkgroup names' })).toBeVisible()
    await axeClean(page)
  })
}
