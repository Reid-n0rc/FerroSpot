// The desktop dashboard grid (#426, viewing): cards sit in the cells of the
// stored layout, in 12 columns (8 on a narrow desktop), and stay there while
// calls come and go. The width rule holds in the default layout, a folded
// card frees only its own columns, a card taller than its cell scrolls
// inside it, and a step up or down is kept across a reload. On the default
// layout no card scrolls inside and Networks shows the longest reflector
// name whole, at every desktop width.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { resetLayout } from './auth.ts'
import { issue, TARGETS } from './targets.ts'

const LAYOUT_KEY = 'ferrospot.dashboard.layout.desktop'
const DEFAULT_ORDER = ['activity', 'now', 'radio', 'networks', 'modes', 'services', 'health']

test.beforeEach(({ request }) => resetLayout(request, TARGETS.sim))
test.afterEach(({ request }) => resetLayout(request, TARGETS.sim))

async function openDashboard(page: Page) {
  await page.goto(`${TARGETS.sim}/`)
  await expect(page.getByRole('region', { name: 'Now' })).toBeVisible()
  // The simulator has no GPS: no Satellites card.
  await expect(page.locator('.grid > [data-card]')).toHaveCount(DEFAULT_ORDER.length)
}

interface Box {
  id: string
  left: number
  top: number
  right: number
  bottom: number
}

/** Every drawn card's box, rounded, in DOM order. */
const boxes = (page: Page): Promise<Box[]> =>
  page.$$eval('.grid > [data-card]', (els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      const px = (n: number) => Math.round(n)
      return { id: (el as HTMLElement).dataset.card!, left: px(r.left), top: px(r.top), right: px(r.right), bottom: px(r.bottom) }
    }),
  )

const box = (all: readonly Box[], id: string) => all.find((b) => b.id === id)!

/** A YSF reflector name of the full 16 characters, longer than the
 * simulator's. */
const LONG_REFLECTOR = 'AMERICA-LINK-NET'

/** Runs in the page before the app: the stream's snapshot says the hotspot
 * is linked to `reflector`, and later link reports are dropped, so the name
 * stays (as statusbar.e2e.ts pins the bar's contents). */
function pinReflector(reflector: string) {
  const Orig = window.EventSource
  const rewrite = (data: string): string => {
    const snap = JSON.parse(data) as { status: Record<string, unknown> }
    snap.status.ysf_link = reflector
    snap.status.ysf_gateway = { action: 'linking', reason: 'established', reflector, protocol: 'YSF', since: new Date().toISOString() }
    return JSON.stringify(snap)
  }
  function Pinned(url: string | URL, init?: EventSourceInit): EventSource {
    const source = new Orig(url, init)
    const add = source.addEventListener.bind(source) as (
      type: string,
      listener: EventListenerOrEventListenerObject,
      opts?: boolean | AddEventListenerOptions,
    ) => void
    const pinned = (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      opts?: boolean | AddEventListenerOptions,
    ) => {
      if (!listener || type === 'link') return
      if (type !== 'snapshot') return add(type, listener, opts)
      const deliver = (ev: Event) => (typeof listener === 'function' ? listener.call(source, ev) : listener.handleEvent(ev))
      add(
        type,
        (ev) => {
          const m = ev as MessageEvent<string>
          deliver(new MessageEvent('snapshot', { data: rewrite(m.data), lastEventId: m.lastEventId }))
        },
        opts,
      )
    }
    source.addEventListener = pinned as EventSource['addEventListener']
    return source
  }
  window.EventSource = Object.assign(Pinned, { CONNECTING: 0, OPEN: 1, CLOSED: 2 } as const) as unknown as typeof EventSource
}

/** The status pills of the Networks card that don't show their whole text:
 * cut with an ellipsis, or reaching past the card's body. */
const cutNetworkPills = (page: Page): Promise<string[]> =>
  page.$$eval('[data-card="networks"] .status-row dd :is(.badge, .badge-text)', (els) =>
    els
      .filter((el) => {
        const body = el.closest('.tile-body-inner')!.getBoundingClientRect()
        const r = el.getBoundingClientRect()
        return el.scrollWidth > el.clientWidth + 1 || r.right > body.right + 1 || r.left < body.left - 1
      })
      .map((el) => el.textContent ?? ''),
  )

for (const width of [1024, 1280, 1440]) {
  test(`at ${width} px the default layout shows a 16-character reflector name whole, and no card scrolls inside`, {
    annotation: issue(426),
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(pinReflector, LONG_REFLECTOR)
    await openDashboard(page)
    const ysf = page.locator('[data-card="networks"] .status-row', { hasText: 'YSF' }).locator('dd .badge')
    await expect(ysf).toContainText(LONG_REFLECTOR)
    // Every card has drawn its data and the cells are marked (a frame later).
    await expect(page.locator('[data-card="services"] .status-row').first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
    expect(await cutNetworkPills(page)).toEqual([])
    // The name and the card's own link at its foot are in the card, not
    // under its edge.
    const inBody = (el: Element) => {
      const body = el.closest('.tile-body-inner')!.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return r.top >= body.top - 1 && r.bottom <= body.bottom + 1
    }
    expect(await ysf.evaluate(inBody)).toBe(true)
    expect(await page.locator('[data-card="networks"]').getByRole('link', { name: 'Open Networks' }).evaluate(inBody)).toBe(true)
    // A fresh install: every card's default cell holds its content.
    expect(await page.$$eval('.grid .tile-body-inner[data-overflow]', (els) => els.map((el) => el.closest<HTMLElement>('[data-card]')?.dataset.card))).toEqual([])
  })
}

/** The maintainer's width rule on the default layout: the pair under
 * Activity fills its width exactly, and everything in a half is as wide as
 * the half. Reading order is the DOM order. */
function expectDefaultArrangement(all: readonly Box[]) {
  expect(all.map((b) => b.id)).toEqual(DEFAULT_ORDER)
  const [activity, now, radio, networks, modes, services, health] = DEFAULT_ORDER.map((id) => box(all, id))
  expect(networks!.left).toBe(activity!.left)
  expect(modes!.right).toBe(activity!.right)
  expect(networks!.top).toBe(modes!.top)
  expect(networks!.bottom).toBe(modes!.bottom)
  expect(modes!.left).toBeGreaterThan(networks!.right)
  expect([services!.left, services!.right]).toEqual([activity!.left, activity!.right])
  for (const right of [radio!, health!]) expect([right.left, right.right]).toEqual([now!.left, now!.right])
  expect(now!.left).toBeGreaterThan(activity!.right)
  expect(now!.top).toBe(activity!.top)
  expect(radio!.top).toBeGreaterThan(now!.bottom)
  expect(networks!.top).toBeGreaterThan(activity!.bottom)
}

for (const width of [1440, 1830]) {
  test(`the default layout keeps the width rule at ${width} px, with no grid chrome while viewing`, {
    annotation: issue(426),
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await openDashboard(page)
    const grid = page.locator('.grid')
    await expect(grid).toHaveAttribute('data-breakpoint', 'desktop')
    expect(await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(12)
    expectDefaultArrangement(await boxes(page))
    await expect(page.locator('.edit-bar')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^(Move|Hide) / })).toHaveCount(0)
    // Nothing pokes out sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}

test('no card moves while calls come and go', { annotation: issue(426) }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // Layout shifts whose source is a card itself. Rows inside Activity and
  // Now move with every call; the cards must not.
  await page.addInitScript(() => {
    const shifted: string[] = []
    ;(window as unknown as { cardShifts: string[] }).cardShifts = shifted
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as { sources?: { node?: Node }[] }[]) {
        for (const source of entry.sources ?? []) {
          const el = source.node instanceof HTMLElement ? source.node : null
          if (el?.matches('.card-slot, .card-slot > .card')) shifted.push(el.closest<HTMLElement>('[data-card]')?.dataset.card ?? '?')
        }
      }
    }).observe({ type: 'layout-shift', buffered: true })
  })
  await openDashboard(page)
  const before = await boxes(page)
  // The simulator runs at several times real speed: a few calls start and end.
  const calls = page.getByTestId('last-heard').locator('li')
  const first = await calls.first().textContent()
  await expect.poll(() => calls.first().textContent(), { timeout: 30_000 }).not.toBe(first)
  await page.waitForTimeout(3000)
  expect(await boxes(page)).toEqual(before)
  expect(await page.evaluate(() => (window as unknown as { cardShifts: string[] }).cardShifts)).toEqual([])
})

test('a folded card keeps its columns and frees only the cards under it', { annotation: issue(426) }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openDashboard(page)
  const open = await boxes(page)
  const toggle = page.getByRole('button', { name: 'Activity details' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(async () => box(await boxes(page), 'networks').top).toBeLessThan(box(open, 'networks').top)
  const folded = await boxes(page)
  expect([box(folded, 'activity').left, box(folded, 'activity').right]).toEqual([box(open, 'activity').left, box(open, 'activity').right])
  expect(box(folded, 'activity').bottom - box(folded, 'activity').top).toBeLessThan(110)
  // The other half didn't move.
  for (const id of ['now', 'radio', 'health']) expect(box(folded, id)).toEqual(box(open, id))
  // Unfolded, everything is back where it was.
  await toggle.click()
  await expect.poll(() => boxes(page)).toEqual(open)
})

test('a card shorter than its content scrolls inside, under its fixed header', { annotation: issue(426) }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // Radio at its smallest height; the other cards fill in around it.
  // Marked unsent, so it is this browser's change and the hotspot's copy
  // doesn't replace it (layoutSync.ts).
  await page.addInitScript(
    ([key, value]) => {
      localStorage.setItem(key!, value!)
      localStorage.setItem('ferrospot.dashboard.layout.unsent', '1')
    },
    [LAYOUT_KEY, JSON.stringify({ version: 2, items: [{ id: 'radio', x: 6, y: 0, w: 6, h: 5 }], hidden: [], order: ['radio'] })],
  )
  await openDashboard(page)
  const slot = page.locator('[data-card="radio"]')
  const body = slot.getByRole('region', { name: 'Radio, more to scroll' })
  await expect(body).toHaveAttribute('tabindex', '0')
  await expect(body).toHaveAttribute('data-more', '')
  expect(await body.evaluate((el) => getComputedStyle(el).overscrollBehaviorY)).toBe('contain')
  const header = slot.locator('.tile-header')
  const headerTop = (await header.boundingBox())!.y
  // From the keyboard: the region scrolls, its header stays, the fade goes at the end.
  await body.focus()
  await page.keyboard.press('End')
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await expect(body).not.toHaveAttribute('data-more', '')
  expect((await header.boundingBox())!.y).toBe(headerTop)
  // A card that fits is no scroll region and takes no extra Tab stop.
  await expect(page.locator('[data-card="modes"] .tile-body-inner')).not.toHaveAttribute('tabindex', '0')
})

test('a step up is kept in this browser, cell for cell, and Tab follows the new order', { annotation: issue(426) }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openDashboard(page)
  await page.getByRole('button', { name: 'Edit layout' }).click()
  await expect(page.getByRole('button', { name: 'Move Activity up' })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Drag / })).toHaveCount(0)
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/me/layout') && r.request().method() === 'PUT' && r.status() === 204,
  )
  await page.getByRole('button', { name: 'Move Radio up' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await saved
  const moved = await boxes(page)
  expect(moved.map((b) => b.id).slice(0, 2)).toEqual(['activity', 'radio'])
  expect(box(moved, 'now').top).toBeGreaterThan(box(moved, 'radio').bottom)
  const stored = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), LAYOUT_KEY))!)
  expect(stored.items.find((i: { id: string }) => i.id === 'radio')).toEqual({ id: 'radio', x: 6, y: 0, w: 6, h: 18 })
  await page.reload()
  await expect(page.getByRole('region', { name: 'Now' })).toBeVisible()
  await expect.poll(() => boxes(page)).toEqual(moved)
})

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`narrow desktop, ${colorScheme}`, () => {
    test.use({ viewport: { width: 1024, height: 768 }, colorScheme })

    test('8 columns with the wide layout scaled, the width rule kept, no axe finding', { annotation: issue(426) }, async ({
      page,
    }) => {
      await openDashboard(page)
      const grid = page.locator('.grid')
      await expect(grid).toHaveAttribute('data-breakpoint', 'desktopNarrow')
      expect(await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(8)
      expectDefaultArrangement(await boxes(page))
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      // A quarter-width card stacks its rows, the status under its label,
      // and no status pill is cut short.
      await expect(page.locator('[data-card="networks"] .status-row dd .badge').first()).toBeVisible()
      expect(
        await page.$$eval('[data-card="networks"] .status-row', (rows) =>
          rows.filter((row) => row.querySelector('dd')!.getBoundingClientRect().top < row.querySelector('dt')!.getBoundingClientRect().bottom).length,
        ),
      ).toBe(0)
      expect(await cutNetworkPills(page)).toEqual([])
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
      // Editing here too.
      await page.getByRole('button', { name: 'Edit layout' }).click()
      await expect(page.getByRole('button', { name: 'Move Radio up' })).toBeEnabled()
      const editing = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(editing.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
      // Wider, the same cards are on 12 columns.
      await page.setViewportSize({ width: 1280, height: 800 })
      await expect(grid).toHaveAttribute('data-breakpoint', 'desktop')
    })
  })
}
