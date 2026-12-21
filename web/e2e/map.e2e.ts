// The Map card (#176, decision 95). The simulator sends no positions and has
// no station location, so the stream's snapshot is given both here, in the
// page, the way sky-card.e2e.ts gives the Satellites card its data. Tiles
// never reach a real tile server: every request to one is answered here
// (a blank tile) or refused (offline).
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { resetLayout } from './auth.ts'
import { BUDGETS } from './budgets.ts'
import { AXE_GAPS } from './gaps.ts'
import { triage } from './lib/axe.ts'
import { unnamed } from './lib/names.ts'
import { issue, TARGETS } from './targets.ts'

/** The simulator's `[web.map]` (the defaults): OpenStreetMap's tiles. */
const TILES = 'https://tile.openstreetmap.org/**'
/** A 1×1 PNG, standing in for every tile. */
const BLANK = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

interface Data {
  /** Merged into `status.station.map`. */
  map?: Record<string, unknown>
  positions: readonly { from: string; mode: string; lat: number; lon: number; ago: number; name?: string }[]
  home?: { lat: number; lon: number }
}

/** Runs in the page before the app: the stream's snapshots carry `data`'s
 * positions, the station's location (`gps`) and `[web.map]` changes. */
function feed({ map, positions, home }: Data) {
  const Orig = window.EventSource
  const now = Date.now() / 1000
  const history = positions.map(({ ago, ...p }) => ({ ...p, t: Math.round(now - ago) }))
  const gps = home && { enabled: false, sky_card: false, location_precision: 'exact', location: { source: 'config', ...home } }
  function WithPositions(url: string | URL, init?: EventSourceInit): EventSource {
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
      const deliver = (ev: Event) => (typeof listener === 'function' ? listener.call(source, ev) : listener.handleEvent(ev))
      if (type !== 'snapshot')
        // A `modem` event carries the station facts again: the same
        // `[web.map]` changes go on them.
        return add(
          type,
          (ev) => {
            const m = ev as MessageEvent<string>
            const body = (() => {
              try {
                return JSON.parse(m.data) as unknown
              } catch {
                return undefined
              }
            })()
            if (!map || !body || typeof body !== 'object' || !('station' in body)) return deliver(ev)
            const station = (body as { station: { map?: object } }).station
            const data = JSON.stringify({ ...body, station: { ...station, map: { ...station.map, ...map } } })
            deliver(new MessageEvent(type, { data, lastEventId: m.lastEventId }))
          },
          opts,
        )
      add(
        type,
        (ev) => {
          const m = ev as MessageEvent<string>
          const snap = JSON.parse(m.data) as { status: { station: { map: object } }; history?: object }
          const station = { ...snap.status.station, map: { ...snap.status.station.map, ...map } }
          const data = JSON.stringify({
            ...snap,
            status: { ...snap.status, station },
            gps: gps ?? null,
            history: { calls: [], minutes: [], samples: [], ...snap.history, positions: history },
          })
          deliver(new MessageEvent('snapshot', { data, lastEventId: m.lastEventId }))
        },
        opts,
      )
    }) as EventSource['addEventListener']
    return source
  }
  window.EventSource = Object.assign(WithPositions, { CONNECTING: 0, OPEN: 1, CLOSED: 2 } as const) as unknown as typeof EventSource
}

const DATA: Data = {
  home: { lat: 38.627, lon: -90.1994 },
  positions: [
    { from: 'KD0MAP', mode: 'DMR', lat: 38.75, lon: -90.4, ago: 120, name: 'Ann' },
    { from: 'N0YSF', mode: 'YSF', lat: 38.5, lon: -90.0, ago: 3000 },
  ],
}

/** Opens the dashboard with `data`; counts the map chunk's requests. */
async function open(page: Page, data: Data, tiles: 'serve' | 'block') {
  const chunks: string[] = []
  page.on('request', (r) => {
    if (/\/assets\/MapCard-[^/]+\.(js|css)$/.test(r.url())) chunks.push(r.url())
  })
  let asked = 0
  await page.route(TILES, (route) => {
    asked++
    return tiles === 'serve' ? route.fulfill({ status: 200, contentType: 'image/png', body: BLANK }) : route.abort('internetdisconnected')
  })
  await page.addInitScript(feed, data)
  await page.goto(`${TARGETS.sim}/`)
  return { chunks, asked: () => asked }
}

test.beforeEach(({ request }) => resetLayout(request, TARGETS.sim))
test.afterEach(({ request }) => resetLayout(request, TARGETS.sim))

test.describe('the Map card', { annotation: issue(176) }, () => {
  test('lists each pin as text, loads its chunk only then, and the CSP allows the tile server for images only', async ({ page, request }) => {
    const { chunks, asked } = await open(page, DATA, 'serve')
    const card = page.getByRole('region', { name: 'Map' })
    await expect(card).toBeVisible({ timeout: 15_000 })
    const list = card.getByRole('list', { name: 'Stations on the map' })
    await expect(list.getByRole('listitem')).toHaveCount(3)
    await expect(list.getByRole('listitem').nth(0)).toContainText('This hotspot')
    await expect(list.getByRole('button', { name: /KD0MAP/ })).toContainText(/km .*\(\d+°\) · 2 min ago/)
    await expect(card.locator('.map-pin')).toHaveCount(3)
    await expect.poll(asked).toBeGreaterThan(0)
    await expect(card.getByTestId('map-offline')).toHaveCount(0)
    expect(chunks.some((u) => u.endsWith('.js'))).toBe(true)
    expect(chunks.some((u) => u.endsWith('.css'))).toBe(true)
    // The attribution, as text.
    await expect(card.locator('.leaflet-control-attribution')).toHaveText('© OpenStreetMap contributors')
    const csp = (await request.get(`${TARGETS.sim}/`)).headers()['content-security-policy']!
    expect(csp).toContain("img-src 'self' data: https://tile.openstreetmap.org;")
    expect(csp).toContain("script-src 'self';")
    expect(csp).toContain("connect-src 'self';")
  })

  test('keyboard: the zoom buttons and each entry, whose details take focus and give it back', async ({ page }) => {
    await open(page, DATA, 'serve')
    const card = page.getByRole('region', { name: 'Map' })
    const zoomIn = card.getByRole('button', { name: 'Zoom in' })
    await zoomIn.focus()
    await expect(zoomIn).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(card.getByRole('button', { name: 'Zoom out' })).toBeFocused()
    // On through the attribution to the list: no trap in the map.
    const entry = card.getByRole('button', { name: /KD0MAP/ })
    for (let i = 0; i < 6 && !(await entry.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(entry).toBeFocused()
    await page.keyboard.press('Enter')
    const details = card.getByTestId('map-details')
    await expect(details.getByRole('heading', { name: 'KD0MAP' })).toBeFocused()
    await expect(details).toContainText('Ann')
    await expect(details.getByRole('link', { name: 'Show calls' })).toHaveAttribute('href', '/activity?call=KD0MAP')
    await page.keyboard.press('Escape')
    await expect(details).toHaveCount(0)
    await expect(entry).toBeFocused()
  })

  test('says so in words when the tiles are blocked, and still lists the positions', async ({ page }) => {
    const { asked } = await open(page, DATA, 'block')
    const card = page.getByRole('region', { name: 'Map' })
    await expect(card.getByTestId('map-offline')).toHaveText("Map tiles can't be loaded; positions are listed below.")
    expect(asked()).toBeGreaterThan(0)
    await expect(card.getByRole('list', { name: 'Stations on the map' }).getByRole('listitem')).toHaveCount(3)
  })

  for (const [why, data] of [
    ['the map is off', { ...DATA, map: { enabled: false } }],
    ['there is nothing to pin', { positions: [] }],
  ] as const) {
    test(`is not there, and loads nothing, while ${why}`, async ({ page }) => {
      const { chunks, asked } = await open(page, data, 'block')
      await expect(page.getByRole('region', { name: 'Now' })).toBeVisible({ timeout: 15_000 })
      // Long enough for a lazy card to have arrived.
      await page.waitForTimeout(2_000)
      await expect(page.getByRole('region', { name: 'Map' })).toHaveCount(0)
      expect(chunks).toEqual([])
      expect(asked()).toBe(0)
    })
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`passes axe and names every control, ${scheme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await open(page, DATA, 'serve')
      const card = page.getByRole('region', { name: 'Map' })
      await expect(card.locator('.map-pin')).toHaveCount(3, { timeout: 15_000 })
      await card.getByRole('button', { name: /KD0MAP/ }).click()
      await expect(card.getByTestId('map-details')).toBeVisible()
      const violations = (
        await new AxeBuilder({ page })
          .include('[data-card="map"]')
          .options({ rules: { 'target-size': { enabled: true } } })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])
          .analyze()
      ).violations
      expect(triage(violations, BUDGETS.a11yFailImpacts, AXE_GAPS).fresh).toEqual([])
      expect(unnamed(await card.ariaSnapshot()).map((m) => m.line)).toEqual([])
    })
  }
})
