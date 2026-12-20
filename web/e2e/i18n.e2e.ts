// Translations on demand (docs/i18n.md, decision 75): English is bundled and
// a translation is its own chunk, loaded after the first render. The language
// picker in Display settings lists every catalogue with its coverage; a
// browser language picks one only when it is at least 80 % translated. The
// tests that need a translation in the build skip until there is one.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { BUDGETS } from './budgets.ts'
import { emulatePhone, openRoute, readTimings, recordTimings, report, waitForCalls } from './lib/browser.ts'
import { LOAD_SAMPLES, longestTask, median } from './lib/metrics.ts'
import { ROUTES } from './routes.ts'
import { TARGETS } from './targets.ts'

const CATALOGUE = /\/assets\/i18n-[^/]+\.js$/

async function openPicker(page: Page) {
  await page.getByRole('button', { name: 'Display settings' }).first().click()
  const group = page.getByRole('dialog', { name: 'Display settings' }).getByRole('group', { name: 'Language' })
  await expect(group).toBeVisible()
  return group
}

/** The translations in the build, from the picker: code, name, coverage. */
async function translations(page: Page) {
  const group = await openPicker(page)
  const out: { code: string; label: string; coverage: number }[] = []
  for (const radio of await group.getByRole('radio').all()) {
    const code = (await radio.getAttribute('value'))!
    if (code === 'auto' || code === 'en') continue
    const label = (await radio.evaluate((el) => el.parentElement!.textContent)) ?? ''
    out.push({ code, label, coverage: Number(/(\d+)\s?%/.exec(label)?.[1]) })
  }
  await page.keyboard.press('Escape')
  return out
}

test('English loads no catalogue chunk', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => void (CATALOGUE.test(new URL(r.url()).pathname) && asked.push(r.url())))
  await page.goto(TARGETS.sim)
  await waitForCalls(page, 1)
  await expect(page.locator('html')).toHaveAttribute('lang', /^en/)
  expect(asked).toEqual([])
})

test('the language picker: Automatic by default, every language with its coverage, no axe findings', async ({ page }) => {
  await page.goto(TARGETS.sim)
  await waitForCalls(page, 1)
  const group = await openPicker(page)
  await expect(group.getByRole('radio', { name: 'Automatic' })).toBeChecked()
  await expect(group.getByRole('radio', { name: 'English' })).not.toBeChecked()
  for (const radio of await group.getByRole('radio').all()) {
    const code = await radio.getAttribute('value')
    if (code !== 'auto' && code !== 'en') await expect(radio).toHaveAccessibleName(/\(\d+\s?% translated\)$/)
  }
  // Let the sheet's opening animation end before measuring contrast.
  await page.waitForTimeout(400)
  const { violations } = await new AxeBuilder({ page })
    .include('[data-testid="set-language"]')
    .options({ rules: { 'target-size': { enabled: true } } })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])
    .analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([])
})

test('picking a language loads it: translated text, English for the rest, never blank', async ({ page }) => {
  await page.goto(TARGETS.sim)
  await waitForCalls(page, 1)
  const [first] = await translations(page)
  test.skip(!first, 'no translation in the build yet')
  // A partial catalogue: only the picker's legend is translated.
  await page.route(`**/assets/i18n-${first!.code}-*.js`, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `export default ${JSON.stringify({ 'display.language.legend': 'Ŀàńĝüàĝé', 'display.language.auto': ' ' })}`,
    }),
  )
  const group = await openPicker(page)
  // click(), not check(): the app draws again in the new language, so the
  // radio check() would wait to see checked is gone, and its group renamed.
  await group.getByRole('radio', { name: new RegExp(`^${first!.label.split(' (')[0]}`) }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${first!.code}`))
  const translated = page.getByRole('dialog', { name: 'Display settings' }).getByRole('group', { name: 'Ŀàńĝüàĝé' })
  await expect(translated).toBeVisible()
  // Blank in the catalogue: English.
  await expect(translated.getByRole('radio', { name: 'Automatic' })).toBeVisible()
  // The picked choice keeps the focus after the app draws again.
  await expect(translated.getByRole('radio', { checked: true })).toBeFocused()
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('')
  // Back to Automatic: English again.
  await translated.getByRole('radio', { name: 'Automatic' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', /^en/)
})

test('a browser language that is barely translated stays English', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'de-DE' })
  try {
    const page = await context.newPage()
    await page.goto(TARGETS.sim)
    await waitForCalls(page, 1)
    const de = (await translations(page)).find((l) => l.code === 'de')
    test.skip(!de || de.coverage >= 80, 'German is well translated (or not in the build)')
    await page.waitForTimeout(1_000)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  } finally {
    await context.close()
  }
})

test('a picked translation costs the first load nothing measurable', async ({ browser }) => {
  test.slow()
  const probe = await browser.newPage()
  await probe.goto(TARGETS.sim)
  await waitForCalls(probe, 1)
  const [first] = await translations(probe)
  await probe.close()
  test.skip(!first, 'no translation in the build yet')
  const lcp: number[] = []
  const longest: number[] = []
  for (let n = 1; n <= LOAD_SAMPLES; n++) {
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await page.addInitScript((code) => window.localStorage.setItem('ferrospot.language', code), first!.code)
      const loaded = page.waitForResponse((r) => CATALOGUE.test(new URL(r.url()).pathname))
      await emulatePhone(page)
      await recordTimings(page)
      await openRoute(page, TARGETS.sim, ROUTES[0]!)
      await loaded
      await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${first!.code}`))
      await page.waitForTimeout(2_000)
      const t = await readTimings(page)
      lcp.push(t.lcp)
      longest.push(longestTask(t.longTasks))
    } finally {
      await context.close()
    }
  }
  report('LCP with a translation, median', median(lcp), ' ms')
  report('longest task with a translation, median', median(longest), ' ms')
  expect.soft(median(lcp), 'largest contentful paint, median (ms)').toBeLessThanOrEqual(BUDGETS.load.lcpMs)
  expect.soft(median(longest), 'longest main-thread task, median (ms)').toBeLessThanOrEqual(BUDGETS.load.longTaskMs)
})
