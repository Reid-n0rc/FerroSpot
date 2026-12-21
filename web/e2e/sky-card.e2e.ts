// The Satellites card keeps its content inside the card (#428): with the
// satellite list open and a full sky (BeiDou's three-digit PRNs, twenty rows),
// nothing runs past the card's right edge in a one-column desktop card
// (~305 px) or on a phone, in both themes; the table scrolls sideways inside
// its own named, focusable region instead.
import { expect, test, type Page } from '@playwright/test'
import { resetLayout } from './auth.ts'
import { WIRE } from '../src/gps/fixture.ts'
import { issue, TARGETS } from './targets.ts'

/** Worst case for width: 14 used of 20 visible, BeiDou PRNs 201-220. */
const SKY = {
  ...WIRE,
  fix: { ...WIRE.fix, used: 14, visible: 20 },
  satellites: Array.from({ length: 20 }, (_, i) => [201 + i, 3, (i * 37) % 360, 10 + ((i * 7) % 80), 23 + i, i < 14]),
}

/** Runs in the page before the app: the stream's snapshot carries `gps`
 * (the card offered, `[gps] sky_card`), and later `gps` events are dropped,
 * so the content stays the worst case. */
function offerSky(gps: typeof SKY) {
  const Orig = window.EventSource
  function Offering(url: string | URL, init?: EventSourceInit): EventSource {
    const source = new Orig(url, init)
    const add = source.addEventListener.bind(source) as (
      type: string,
      listener: EventListenerOrEventListenerObject,
      opts?: boolean | AddEventListenerOptions,
    ) => void
    source.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      opts?: boolean | AddEventListenerOptions,
    ) => {
      if (!listener || type === 'gps') return
      if (type !== 'snapshot') return add(type, listener, opts)
      const deliver = (ev: Event) => (typeof listener === 'function' ? listener.call(source, ev) : listener.handleEvent(ev))
      add(
        type,
        (ev) => {
          const m = ev as MessageEvent<string>
          const data = JSON.stringify({ ...JSON.parse(m.data), gps })
          deliver(new MessageEvent('snapshot', { data, lastEventId: m.lastEventId }))
        },
        opts,
      )
    }) as EventSource['addEventListener']
    return source
  }
  window.EventSource = Object.assign(Offering, { CONNECTING: 0, OPEN: 1, CLOSED: 2 } as const) as unknown as typeof EventSource
}

/** What pokes past the card's right edge (outside the table's own scroll
 * region), and the scroll region's sizes. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('[data-card="satellites"] .card')!
    const right = card.getBoundingClientRect().right
    const scroller = card.querySelector<HTMLElement>('.table-scroll')!
    const out = [...card.querySelectorAll<Element>('*')]
      .filter((el) => !scroller.contains(el) || el === scroller)
      .filter((el) => el.getBoundingClientRect().right > right + 0.5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`)
    return { out, width: card.getBoundingClientRect().width, scroll: scroller.scrollWidth, client: scroller.clientWidth }
  })

const VIEWS = [
  // A wide window with ~305 px grid columns, as on the maintainer's rig.
  { name: 'desktop one-column card', viewport: { width: 1840, height: 1000 }, mobile: false, column: 305 },
  { name: 'phone 360x640', viewport: { width: 360, height: 640 }, mobile: true, column: 0 },
] as const

test.beforeEach(({ request }) => resetLayout(request, TARGETS.sim))
test.afterEach(({ request }) => resetLayout(request, TARGETS.sim))

for (const colorScheme of ['light', 'dark'] as const) {
  for (const v of VIEWS) {
    test.describe(`Satellites card, ${v.name}, ${colorScheme}`, () => {
      test.use({ viewport: v.viewport, colorScheme, isMobile: v.mobile, hasTouch: v.mobile })

      test('the open satellite list stays inside the card', { annotation: issue(428) }, async ({ page }) => {
        await page.addInitScript(offerSky, SKY)
        await page.goto(TARGETS.sim + '/')
        const card = page.locator('[data-card="satellites"] .card')
        await expect(card).toHaveCount(1, { timeout: 30_000 })
        // Pin the grid's columns to the rig's width, whatever the sidebar.
        if (v.column) await page.addStyleTag({ content: `.grid { grid-template-columns: repeat(auto-fill, ${v.column}px) !important; }` })
        await expect(card.getByTestId('sat-count')).toHaveText('14 used, 20 visible')
        await card.locator('summary', { hasText: 'Satellite list' }).click()
        await expect(card.getByTestId('sat-table').locator('tbody tr')).toHaveCount(20)

        const m = await overflow(page)
        if (v.column) expect(Math.round(m.width)).toBe(v.column)
        expect(m.out, 'elements past the card edge').toEqual([])
        // The table is wider than the card: it scrolls in its region.
        expect(m.scroll).toBeGreaterThan(m.client)

        // The region is named after the summary and takes keyboard focus.
        const region = card.getByRole('region', { name: 'Satellite list' })
        await expect(region).toHaveAttribute('tabindex', '0')
        await region.focus()
        await page.keyboard.press('ArrowRight')
        await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
      })
    })
  }
}
