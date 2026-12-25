// The phone tab bar is always on screen (#787, docs/ux.md "Navigation").
//
// On a phone, Chrome widens the layout viewport to fit anything wider than
// the screen (`innerWidth` grows past the device width) and keeps its aspect
// ratio, so the viewport grows taller too. The fixed tab bar sits at the
// bottom of that larger viewport, below the visible screen, and the page has
// to be scrolled to reach it. The tab bar's own five labelled tabs were
// enough to do it at larger text sizes, and so was the status bar (#523).
// A desktop context never widens the layout viewport, so this runs as a
// phone (`isMobile`).
import { expect, test, type Page } from '@playwright/test'
import { issue, TARGETS } from './targets.ts'

const SIZES = [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
] as const

/** Root font size: the default, and the browser's text size setting raised. */
const TEXT = [100, 150, 200] as const

/** Every top-level page: the tab bar's own links. */
async function tabs(page: Page): Promise<string[]> {
  const nav = page.getByRole('navigation', { name: 'Main' })
  await expect(nav.getByRole('link').first()).toBeVisible()
  return nav.getByRole('link').evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).pathname))
}

/** Where the tab bar is, against the screen and the layout viewport. */
const place = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector('.sidebar')!.getBoundingClientRect()
    const links = [...document.querySelectorAll('.site-nav a')].map((a) => a.getBoundingClientRect())
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      barBottom: Math.round(bar.bottom),
      tabsOff: links.filter((r) => r.left < -0.5 || r.right > window.innerWidth + 0.5).length,
    }
  })

for (const signedIn of [true, false]) {
  for (const size of SIZES) {
    for (const text of TEXT) {
      const name = `${size.width}×${size.height}, ${text} % text, ${signedIn ? 'signed in' : 'signed out'}`
      test.describe(name, () => {
        test.use({
          viewport: size,
          isMobile: true,
          hasTouch: true,
          ...(signedIn ? {} : { storageState: { cookies: [], origins: [] } }),
        })

        test('the tab bar is on screen on every top-level page', { annotation: issue(787) }, async ({ page }) => {
          // Larger text before the first layout, as the browser's text size
          // setting gives it (the CSP refuses an inline <style>).
          if (text !== 100) {
            await page.addInitScript((p) => {
              document.addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = `${p}%`))
            }, text)
          }
          await page.goto(`${TARGETS.sim}/`)
          const paths = await tabs(page)
          expect(paths.length).toBeGreaterThanOrEqual(4)
          for (const path of paths) {
            await page.goto(`${TARGETS.sim}${path}`)
            // A page a viewer can't open shows the sign-in page, which has no tab bar.
            await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
            if (!(await page.locator('.sidebar').count())) {
              expect(signedIn, `${path} has the tab bar when signed in`).toBe(false)
              continue
            }
            await page.evaluate(() => document.fonts.ready)
            await page.waitForTimeout(300)
            const at = await place(page)
            // The layout viewport is the screen: nothing widened it.
            expect({ path, innerWidth: at.innerWidth, innerHeight: at.innerHeight }).toEqual({
              path,
              innerWidth: size.width,
              innerHeight: size.height,
            })
            expect(at.scrollWidth, `${path} scrolls sideways`).toBeLessThanOrEqual(size.width)
            // The bar ends at the screen's bottom edge, every tab inside it.
            expect(at.barBottom, `${path}: tab bar bottom`).toBeLessThanOrEqual(size.height)
            expect(at.tabsOff, `${path}: tabs past the screen's edge`).toBe(0)
            // Nothing is cut off for good: a status bar control that doesn't
            // fit scrolls into view inside the bar (Search, Sign in).
            const unreachable = await page.evaluate(() => {
              const bar = document.querySelector<HTMLElement>('.status-bar')!
              const out = [...bar.querySelectorAll<HTMLElement>('button, a[href]')]
                .filter((el) => el.getClientRects().length > 0)
                .filter((el) => {
                  el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                  const r = el.getBoundingClientRect()
                  return r.left < -0.5 || r.right > window.innerWidth + 0.5
                })
                .map((el) => el.getAttribute('aria-label') ?? el.textContent)
              bar.scrollLeft = 0
              window.scrollTo(0, 0)
              return out
            })
            expect(unreachable, `${path}: status bar controls out of reach`).toEqual([])
            // The page clips sideways (html, body), so a control in the main
            // content past an edge would be cut off for good: each one fits
            // the screen. A control inside a box that scrolls sideways on
            // purpose (the pager's track) is checked by that box instead.
            const cut = await page.evaluate(() => {
              const main = document.querySelector('main')!
              const scroller = (el: Element): Element | null => {
                for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
                  if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return p
                }
                return null
              }
              const boxes = new Set<Element>()
              for (const el of main.querySelectorAll('button, a[href], input, select, textarea')) {
                if (el.closest('[inert], [hidden]') || el.getClientRects().length === 0) continue
                boxes.add(scroller(el) ?? el)
              }
              const out = [...boxes]
                .filter((el) => {
                  el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                  const r = el.getBoundingClientRect()
                  return r.left < -0.5 || r.right > window.innerWidth + 0.5
                })
                .map((el) => {
                  const r = el.getBoundingClientRect()
                  const name = el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30) ?? ''
                  return `${el.tagName.toLowerCase()}.${el.className} "${name}" x ${Math.round(r.left)}–${Math.round(r.right)}`
                })
              window.scrollTo(0, 0)
              return out
            })
            expect(cut, `${path}: main content controls past the screen's edge`).toEqual([])
          }
        })
      })
    }
  }
}
