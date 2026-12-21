// The browse view (#424) against the real image: Settings → Network logins opens
// every YSF reflector and FCS room in a sheet with an empty search, the grid
// works with the keyboard, axe finds nothing in either theme, and on the
// low-end phone profile opening it holds no long task over the budget (the
// list is windowed). A pick sets the startup reflector; nothing is applied.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { BUDGETS } from './budgets.ts'
import { emulatePhone, readTimings, recordTimings } from './lib/browser.ts'
import { issue, TARGETS } from './targets.ts'

/** Every WCAG A/AA rule, plus `target-size` (off by default in axe 4.x). */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']

async function axeClean(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: { 'target-size': { enabled: true } } })
    .withTags(WCAG)
    .include('[data-testid="browse-sheet-ysf"]')
    .analyze()
  expect(violations.map((v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
}

const focusedName = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement
    return el?.getAttribute('aria-label') ?? el?.textContent ?? ''
  })

/** The status line for `n` targets, as en.json words it. */
const countText = (n: number) => (n === 1 ? '1 reflector or room' : `${n.toLocaleString('en')} reflectors and rooms`)

/** What the hotspot's #353 endpoint lists: the UX image is built without the
 * host-file snapshot (only image.yml bundles it), so it may have FCS rooms
 * only. The counts below come from it, not from an assumed mix. */
async function listed(page: Page): Promise<{ ysf: string[][]; fcs: string[][] }> {
  const r = await page.request.get(`${TARGETS.sim}/api/v1/hostfiles/ysf-reflectors`)
  expect(r.ok()).toBe(true)
  const body = (await r.json()) as { ysf: { entries: string[][] }; fcs: { entries: string[][] } }
  return { ysf: body.ysf.entries, fcs: body.fcs.entries }
}

test('reflectors and rooms are browsed without a name, with the keyboard, in both themes', { annotation: issue(424) }, async ({ page }) => {
  await page.goto(`${TARGETS.sim}/settings/networks`)
  const box = page.getByRole('combobox', { name: 'Startup reflector' })
  await expect(box).toBeVisible()
  const { ysf, fcs } = await listed(page)
  // FCS rooms always ship in the image.
  expect(fcs.length).toBeGreaterThan(1000)
  const total = ysf.length + fcs.length

  await page.getByRole('button', { name: 'Browse reflectors and rooms' }).click()
  const sheet = page.getByRole('dialog', { name: 'Browse reflectors and rooms' })
  const search = sheet.getByRole('searchbox', { name: 'Search reflectors and rooms' })
  const status = sheet.getByRole('status')
  await expect(search).toBeFocused()
  // An empty search lists everything the endpoint has.
  const grid = sheet.getByRole('grid', { name: 'Reflectors and rooms' })
  await expect(grid).toBeVisible()
  await expect(status).toHaveText(countText(total))
  await expect(grid).toHaveAttribute('aria-rowcount', String(total))
  // Windowed: a screenful of rows, not thousands.
  expect(await grid.getByRole('row').count()).toBeLessThan(60)

  await axeClean(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => Promise.all(document.getAnimations().map((x) => x.finished.catch(() => undefined))))
  await page.waitForTimeout(250)
  await axeClean(page)
  await page.emulateMedia({ colorScheme: 'light' })

  // The type filter offers only the types listed, and narrows to exactly them.
  const type = sheet.getByLabel('Type')
  const types = await type.getByRole('option').allTextContents()
  expect(types).toEqual(['All types', ...(ysf.length > 0 ? ['YSF reflectors'] : []), 'FCS rooms'])
  await type.selectOption('fcs')
  await expect(status).toHaveText(countText(fcs.length))
  // The search narrows within it: the rooms whose room, server or name has it.
  const q = 'fcs0029'
  const rooms = fcs.filter(([room, name]) => `${room}\n${room!.slice(0, 6)}\n${name}`.toLowerCase().includes(q))
  expect(rooms.length).toBeGreaterThan(0)
  expect(rooms.length).toBeLessThan(fcs.length)
  await search.fill(q)
  await expect(status).toHaveText(countText(rooms.length))
  await expect(grid).toHaveAttribute('aria-rowcount', String(rooms.length))

  // Into the grid, then the arrows, Home, the star and type-ahead.
  await search.fill('')
  await expect(status).toHaveText(countText(fcs.length))
  await grid.getByRole('button').first().focus()
  const first = await focusedName(page)
  await page.keyboard.press('ArrowDown')
  expect(await focusedName(page)).not.toBe(first)
  await page.keyboard.press('Home')
  expect(await focusedName(page)).toBe(first)
  await page.keyboard.press('ArrowRight')
  expect(await focusedName(page)).toMatch(/^Favourite FCS/)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('FCS0029')
  expect(await focusedName(page)).toMatch(/^FCS0029/)
  await page.keyboard.press('Enter')
  await expect(sheet).toBeHidden()
  await expect(box).toHaveValue(/^FCS0029\d$/)
})

test('opening the browse view on a low-end phone holds no long task over budget', { annotation: issue(424) }, async ({ page }) => {
  await page.setViewportSize({ width: BUDGETS.device.narrowWidthPx, height: 780 })
  await recordTimings(page)
  await page.goto(`${TARGETS.sim}/settings/networks`)
  await expect(page.getByRole('combobox', { name: 'Startup reflector' })).toBeVisible()
  // Let the list arrive first: what is measured is the view, not the request.
  await expect(page.getByText(/FCS rooms/).first()).toBeVisible()
  await emulatePhone(page, { network: false })
  const before = await readTimings(page)
  await page.getByRole('button', { name: 'Browse reflectors and rooms' }).click()
  const grid = page.getByRole('grid', { name: 'Reflectors and rooms' })
  await expect(grid).toBeVisible({ timeout: 15_000 })
  // Typing narrows without a long task either.
  await page.getByRole('searchbox', { name: 'Search reflectors and rooms' }).pressSequentially('de')
  await page.waitForTimeout(500)
  const after = await readTimings(page)
  const longest = Math.max(0, ...after.longTasks.filter((t) => t.startTime > before.now).map((t) => t.duration))
  expect(longest).toBeLessThan(BUDGETS.load.longTaskMs)
  // The full-height sheet on a phone.
  const sheet = page.getByRole('dialog', { name: 'Browse reflectors and rooms' })
  const box = await sheet.boundingBox()
  expect(box?.height).toBeGreaterThan(700)
})
