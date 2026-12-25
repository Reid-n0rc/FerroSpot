// The status bar with its widest realistic contents fits at every desktop
// width (#324): a long host name, a split frequency with 12.5 kHz steps, two
// DMR networks logged in with talkgroups on both slots, a long YSF room, a
// call on air from a long callsign, and the Sign in button a viewer gets
// (decision 53). Nothing in the bar ends past its edge, nothing scrolls
// sideways, and Search keeps its full target and its visible name. Pills that
// don't fit fold into the +N count on the status pill instead.
//
// Deterministic: the simulator's first snapshot is rewritten in the browser
// to these contents and every later change is dropped (heartbeats still
// pass, so the Live pill stays live), so no random traffic decides a result.
import { expect, test } from '@playwright/test'
import { issue, TARGETS } from './targets.ts'

/** The widest contents an operator can realistically have on the bar. */
const WORST = {
  host: 'ferrospot-north-shack-pi5',
  radio: { tx_frequency_hz: 433_612_500, rx_frequency_hz: 438_812_500, duplex: true },
  ysf: 'AMERICA-LINK-NET',
  networks: ['BrandMeister', 'TGIF'],
  colourCode: 12,
  caller: 'VE3/KD9ABCD/P',
} as const

const WIDTHS = [1024, 1280, 1366, 1440, 1600] as const
const THEMES = ['light', 'dark'] as const

/** Runs in the page before the app: the typed stream's first snapshot gets
 * `WORST`, later status events are dropped. */
function pinStream(worst: typeof WORST) {
  const DROP = new Set(['call', 'modem', 'link', 'health', 'service'])
  const Orig = window.EventSource
  const rewrite = (data: string): string => {
    const snap = JSON.parse(data) as { status: Record<string, unknown> & { station?: Record<string, unknown> } }
    const s = snap.status
    const at = (ago: number) => new Date(Date.now() - ago * 1000).toISOString()
    const call = (from: string, to: string, slot: number, ago: number, active = false) => ({
      mode: 'DMR',
      slot,
      from,
      to,
      source: active ? 'rf' : 'network',
      started: at(ago),
      ...(active ? { state: 'start' } : { state: 'end', duration_s: 3.2, ber_pct: 0.4 }),
    })
    s.host = worst.host
    s.radio = worst.radio
    s.ysf_link = worst.ysf
    s.modem_open = true
    s.connected = true
    s.modes = { DMR: { enabled: true, supported: true }, YSF: { enabled: true, supported: true } }
    s.dmr_networks = Object.fromEntries(
      worst.networks.map((n) => [n, { action: 'logged_in', state: 'logged_in', since: at(600) }]),
    )
    const station = s.station ?? {}
    station.dmr = { ...((station.dmr as object) ?? {}), color_code: worst.colourCode }
    s.station = station
    s.last_heard = [
      call(worst.caller, 'TG 3100999', 2, 2, true),
      call('N0CALL', 'TG 313136', 2, 40),
      call('W1AW', 'TG 3100', 1, 60),
      call('K0ABC', 'TG 91', 1, 90),
    ]
    return JSON.stringify({ ...snap, status: s, history: { calls: s.last_heard, minutes: [], samples: [] } })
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
      if (!listener || DROP.has(type)) return
      if (type !== 'snapshot') return add(type, listener, opts)
      const deliver = (ev: Event) =>
        typeof listener === 'function' ? listener.call(source, ev) : listener.handleEvent(ev)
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

for (const width of WIDTHS) {
  for (const theme of THEMES) {
    for (const collapsed of [false, true]) {
      const name = `${width} px, ${theme}, sidebar ${collapsed ? 'collapsed' : 'expanded'}`
      test.describe(name, () => {
        test.use({ viewport: { width, height: 800 }, colorScheme: theme, storageState: { cookies: [], origins: [] } })

        test('the status bar fits its widest contents', { annotation: issue(324) }, async ({ page }) => {
          await page.addInitScript(pinStream, WORST)
          if (collapsed) await page.addInitScript(() => localStorage.setItem('ferrospot.sidebar', 'collapsed'))
          await page.goto(`${TARGETS.sim}/`)
          const bar = page.locator('.status-bar')
          // The contents are in: the call on air, the viewer's Sign in.
          await expect(bar.getByTestId('now')).toContainText(WORST.caller)
          await expect(bar.getByTestId('sign-in')).toBeVisible()
          const search = bar.getByRole('button', { name: 'Search, Ctrl K' })
          await expect(search).toBeVisible()
          // Let the bar settle (fonts, the fold), then measure.
          await page.evaluate(() => document.fonts.ready)
          await page.waitForTimeout(300)
          const fit = await page.evaluate(() => {
            const doc = document.documentElement
            const main = document.querySelector('main')!
            const header = document.querySelector('.status-bar')!
            const box = header.getBoundingClientRect()
            const cut = [...header.querySelectorAll('*')]
              .filter((e) => !e.closest('.visually-hidden, .sheet, .overlay'))
              // Now ellipsises inside its own box; its box is checked.
              .filter((e) => !e.closest('.sb-now') || e.classList.contains('sb-now'))
              .filter((e) => e.getClientRects().length > 0)
              .filter((e) => {
                const r = e.getBoundingClientRect()
                return r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1)
              })
              .map((e) => e.outerHTML.slice(0, 80))
            return {
              page: doc.scrollWidth - doc.clientWidth,
              main: main.scrollWidth - main.clientWidth,
              bar: header.scrollWidth - header.clientWidth,
              cut,
            }
          })
          expect(fit).toEqual({ page: 0, main: 0, bar: 0, cut: [] })
          // Search keeps its full target: 44 px wide, 36 px tall on a desktop.
          const s = (await search.boundingBox())!
          expect(s.width).toBeGreaterThanOrEqual(44)
          expect(s.height).toBeGreaterThanOrEqual(36)
          // Every radio pill is in the bar, behind the healthy chip (#130) or
          // counted in the status pill's +N.
          const ids = ['sb-host', 'sb-freq', 'sb-modem', 'sb-link-dmr', 'sb-link-ysf']
          const inBar = await bar.locator(ids.map((id) => `[data-testid="${id}"]:visible`).join(', ')).count()
          // (On the full bar only: below it the chip isn't shown, and +N counts them.)
          const chip = bar.getByTestId('sb-normal')
          const behind = ids.map((id) => `[data-testid="sb-normal-list"] [data-testid="${id}"]`).join(', ')
          const tucked = (await chip.isVisible()) ? await bar.locator(behind).count() : 0
          const more = bar.getByTestId('sb-more')
          const folded = (await more.count()) ? Number(/\d+/.exec(await more.innerText())![0]) : 0
          expect(inBar + tucked + folded).toBe(5)
        })
      })
    }
  }
}

// The healthy chip's list hangs below the full bar (#130), so the bar must
// not clip what passes its edges there: a sideways scroll on the bar (#787,
// for phones) would make it scroll vertically too and cut the list off.
test.describe('1440 × 900, the healthy chip open', () => {
  test.use({ viewport: { width: 1440, height: 900 }, storageState: { cookies: [], origins: [] } })

  test('its pills show below the bar and can be clicked', { annotation: [issue(130), issue(787)] }, async ({ page }) => {
    await page.addInitScript(pinStream, WORST)
    await page.goto(`${TARGETS.sim}/`)
    const bar = page.locator('.status-bar')
    const chip = bar.getByTestId('sb-normal')
    await expect(chip).toBeVisible()
    await chip.click()
    const list = bar.getByTestId('sb-normal-list')
    await expect(list).toBeVisible()
    const at = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>('.status-bar')!
      const pill = document.querySelector('[data-testid="sb-normal-list"] .pill')!
      const r = pill.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      // The list counts in the bar's scrollHeight either way; what matters
      // is that the bar is no scroll box, so it can't scroll down to it.
      header.scrollTop = 50
      const scrolls = header.scrollTop
      header.scrollTop = 0
      return {
        scrolls,
        below: r.top >= header.getBoundingClientRect().bottom,
        hit: !!hit?.closest('[data-testid="sb-normal-list"]'),
      }
    })
    expect(at).toEqual({ scrolls: 0, below: true, hit: true })
  })
})
