// The Now card's Links block fits a narrow phone and larger text (#606, UI
// criteria line 24): nothing scrolls sideways, a talkgroup number, a state
// word or a reflector is never cut, and every value stays inside the card.
//
// Deterministic: the simulator's first snapshot is rewritten in the browser
// (two DMR networks, one failing its login, YSF relinking to a 16-character
// reflector) and later status events are dropped; `GET /api/v1/links` is a
// fixture with two talkgroups on slot 1, one of them 6 digits.
import { expect, test } from '@playwright/test'
import { issue, TARGETS } from './targets.ts'

const REFLECTOR = 'AMERICA-LINK-NET'

const LINKS = {
  providers: [
    {
      mode: 'dmr',
      call_mode: 'DMR',
      capabilities: {
        how: 'live',
        actions: ['link'],
        targets: {
          kind: 'talkgroups',
          slots: [
            { slot: 1, how: 'live', statics: [{ talkgroup: 312752, name: 'Missouri Statewide' }, { talkgroup: 3100, name: 'USA' }] },
            { slot: 2, how: 'live', statics: [{ talkgroup: 91, name: 'World' }] },
          ],
          profile: { network: 'BM', source: 'brandmeister_api', fetched_at: Math.floor(Date.now() / 1000), editable: true },
        },
      },
      state: { networks: {}, selected: {} },
    },
  ],
}

/** Runs in the page before the app: the first snapshot gets the rows above,
 * later status events are dropped. */
function pinStream(reflector: string) {
  const DROP = new Set(['call', 'modem', 'link', 'health', 'service'])
  const Orig = window.EventSource
  const rewrite = (data: string): string => {
    const snap = JSON.parse(data) as { status: Record<string, unknown> & { station?: Record<string, unknown> } }
    const s = snap.status
    const since = new Date(Date.now() - 600_000).toISOString()
    s.modes = { DMR: { enabled: true, supported: true }, YSF: { enabled: true, supported: true } }
    const station = s.station ?? {}
    station.dmr = {
      ...((station.dmr as object) ?? {}),
      slots: [1, 2],
      networks: [
        { name: 'BM', enabled: true },
        { name: 'TGIF', enabled: true },
      ],
    }
    s.station = station
    s.dmr_networks = {
      BM: { action: 'linking', state: 'logged_in', since },
      TGIF: { action: 'failed', state: 'failed', reason: 'login', since },
    }
    s.ysf_gateway = { action: 'relinking', reflector, since }
    return JSON.stringify({ ...snap, status: s })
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

const CASES = [
  { width: 320, text: 100 },
  { width: 320, text: 200 },
  { width: 390, text: 200 },
] as const

for (const { width, text } of CASES) {
  test(`${width} px at ${text} % text: the Links block wraps, nothing is cut`, { annotation: issue(606) }, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.addInitScript(pinStream, REFLECTOR)
    await page.route('**/api/v1/links', (route) => route.fulfill({ json: LINKS }))
    await page.goto(`${TARGETS.sim}/`)
    // Larger text, as the browser's text size setting gives it, set through
    // the CSSOM (the CSP refuses an inline <style>).
    if (text !== 100) await page.evaluate((p) => (document.documentElement.style.fontSize = `${p}%`), text)
    const block = page.getByTestId('now-links')
    await expect(block.getByTestId('now-link-dmr-1')).toContainText('TG 312752')
    await expect(block.getByTestId('now-link-dmr-net-TGIF')).toContainText('Login failed')
    await expect(block.getByTestId('now-link-ysf')).toContainText(`Relinking to ${REFLECTOR}`)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)

    const fit = await block.evaluate((el) => {
      const card = el.closest('.card')!.getBoundingClientRect()
      const values = [...el.querySelectorAll<HTMLElement>('.now-link .mono, .now-link .badge-text')]
      return {
        values: values.length,
        page: document.documentElement.scrollWidth - window.innerWidth,
        cut: values.filter((v) => v.scrollWidth > v.clientWidth).map((v) => `${v.textContent}: ${v.scrollWidth} > ${v.clientWidth}`),
        outside: values
          .filter((v) => {
            const r = v.getBoundingClientRect()
            return r.left < card.left - 0.5 || r.right > card.right + 0.5 || r.top < card.top - 0.5 || r.bottom > card.bottom + 0.5
          })
          .map((v) => v.textContent),
      }
    })
    // Two talkgroups and TG 91, the Login failed chip, the Relinking chip.
    expect(fit.values).toBeGreaterThanOrEqual(5)
    expect({ page: Math.max(fit.page, 0), cut: fit.cut, outside: fit.outside }).toEqual({ page: 0, cut: [], outside: [] })
  })
}
