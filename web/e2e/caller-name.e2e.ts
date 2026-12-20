// Caller names in call rows (#184, #339): a name gives way first when a row
// is narrow, but it is never left as a stub like `A…`. Below about three
// letters it drops out of sight (tiles.css), so every name drawn on the
// first line has at least its minimum width.
import { expect, test, type Page } from '@playwright/test'
import { waitForActivity, waitForCalls } from './lib/browser.ts'
import { TARGETS } from './targets.ts'

/** Names shown on their row's line that are narrower than their minimum. */
function stubs(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.call-who .caller-name, .arow-who .caller-name')].flatMap((box) => {
      const name = box.querySelector('bdi')
      if (!name || box.clientWidth === 0) return []
      const onLine = name.getBoundingClientRect().top - box.getBoundingClientRect().top < 1
      const cut = name.getBoundingClientRect().width > box.clientWidth + 1
      // About three characters (1 ch is about half an em in the UI font).
      const floor = parseFloat(getComputedStyle(name).fontSize) * 1.5
      return onLine && cut && box.clientWidth < floor ? [`${name.textContent} ${box.clientWidth}/${floor}`] : []
    }),
  )
}

for (const width of [390, 1024, 1280, 1440]) {
  test(`no caller name is cut to a stub at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(TARGETS.sim)
    await waitForCalls(page, 3)
    expect(await stubs(page), 'dashboard').toEqual([])
    await page.goto(`${TARGETS.sim}/activity`)
    await waitForActivity(page, 3)
    expect(await stubs(page), 'activity').toEqual([])
  })
}
