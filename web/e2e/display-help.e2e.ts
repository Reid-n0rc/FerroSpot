// Display settings, help on demand (#572): an (i) opened from the keyboard,
// Esc closing only the tip, an open tip's axe pass in both themes, and the
// sheet's height on a phone. Nothing is changed: only the sheet is opened.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { issue, TARGETS } from './targets.ts'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const TIP = /^Hidden from the dashboard's Activity card/
/** The sheet's scroll height on a 390 × 844 phone on main before #572
 * (bd573714, the demo build in this Playwright image). Moving the hints
 * makes it 18 % shorter (2096 px); UI criterion 5's 25 % waits on the
 * Language picker (see the PR). */
const MAIN_PHONE_HEIGHT = 2556
const SHORTER = 0.15

async function openSheet(page: Page) {
  await page.goto(TARGETS.sim)
  // On a phone the sidebar is hidden; the status sheet has the button.
  if (page.viewportSize()!.width < 600) await page.getByTestId('health-pill').click()
  await page.getByRole('button', { name: 'Display settings' }).locator('visible=true').first().click()
  const sheet = page.getByRole('dialog', { name: 'Display settings' })
  await expect(sheet).toBeVisible()
  return sheet
}

test('an (i) opens from the keyboard; Esc closes the tip, then the sheet', { annotation: issue(572) }, async ({ page }) => {
  const sheet = await openSheet(page)
  const button = sheet.getByRole('button', { name: 'About Short key-ups (kerchunks)' })
  await button.focus()
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Enter')
  await expect(sheet.getByText(TIP)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet.getByText(TIP)).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await expect(button).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`an open tip in the sheet has no axe findings (${scheme})`, { annotation: issue(572) }, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const sheet = await openSheet(page)
    await sheet.getByRole('button', { name: 'About Short key-ups (kerchunks)' }).click()
    await expect(sheet.getByText(TIP)).toBeVisible()
    const { violations } = await new AxeBuilder({ page })
      .options({ rules: { 'target-size': { enabled: true } } })
      .withTags(WCAG)
      .include('.sheet')
      .analyze()
    expect(violations.map((v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
  })
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('the sheet is shorter than before, and the first tip shows whole', { annotation: issue(572) }, async ({ page }) => {
    const sheet = await openSheet(page)
    const body = sheet.locator('.sheet-body')
    const height = await body.evaluate((el) => el.scrollHeight)
    test.info().annotations.push({ type: 'sheet scroll height', description: `${height} px (main: ${MAIN_PHONE_HEIGHT} px)` })
    expect(height).toBeLessThanOrEqual(MAIN_PHONE_HEIGHT * (1 - SHORTER))
    // The Language (i) is the first: its tip, above the setting, stays
    // inside the sheet's scroll area.
    await sheet.getByRole('button', { name: 'About Language' }).tap()
    const tip = sheet.locator('.toggletip-tip')
    await expect(tip).toBeVisible()
    const [t, b] = [(await tip.boundingBox())!, (await body.boundingBox())!]
    expect(t.y).toBeGreaterThanOrEqual(b.y)
    expect(t.x + t.width).toBeLessThanOrEqual(b.x + b.width)
  })
})
