// The demo M17 hotspot's link control (#704): the provider, a change with
// its restart, and a request held while a call is on air.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeSnapshot } from '../decode.ts'
import { decodeLinks } from '../links/api.ts'
import { demoEvents, demoHold, demoResponse, demoSnapshot, installDemo, setDemoAuth, setDemoHotspot } from './install.ts'
import { demoLinksResponse } from './links.ts'
import { M17_SCRIPT, m17SnapshotAt } from './m17.ts'
import {
  DEMO_M17_HOLD_MS,
  DEMO_M17_POLL_MS,
  DEMO_M17_REFLECTORS,
  DEMO_M17_RESTART_MS,
  demoM17Hold,
  demoM17OnAir,
  resetDemoM17Links,
  setDemoM17Variant,
  withDemoM17Link,
} from './m17Links.ts'
import { PERIOD_S } from './scenario.ts'

const LOOP = PERIOD_S * 1000
const T0 = Math.ceil(Date.UTC(2026, 11, 23) / LOOP) * LOOP
const at = (s: number) => T0 + s * 1000
/** Between calls, and during the first call of the loop. */
const QUIET = at(34)
const ON_AIR = at(M17_SCRIPT[0]!.at + 1)

const post = (mode: string, body: unknown, now = QUIET) =>
  demoLinksResponse('POST', `/api/v1/links/${mode}`, now, typeof body === 'string' ? body : JSON.stringify(body), 'm17')!
/** The M17 provider's `targets`, as the hotspot sends them (`links/m17.rs`). */
const targets = async (now = QUIET): Promise<{ reflectors: string[]; current: { reflector: string | null; module: string | null } }> => {
  const list = await demoLinksResponse('GET', '/api/v1/links', now, undefined, 'm17')!.json()
  return list.providers.find((p: { mode: string }) => p.mode === 'm17').capabilities.targets
}
const link = (now: number) => withDemoM17Link(m17SnapshotAt(now), now).m17_gateway

afterEach(() => {
  resetDemoM17Links()
  setDemoHotspot('mmdvm')
  setDemoAuth('signed-in')
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('demo M17 link control', () => {
  it('lists M17 as changed through a restart, and the other modes as off', async () => {
    const raw = await demoLinksResponse('GET', '/api/v1/links', QUIET, undefined, 'm17')!.json()
    const list = decodeLinks(raw)
    expect(list.map((p) => [p.mode, p.how])).toEqual([
      ['ysf', 'unavailable'],
      ['dmr', 'unavailable'],
      ['m17', 'restart'],
    ])
    expect(list[0]?.reason).toContain('YSF is off')
    expect(list[2]).toMatchObject({ callMode: 'M17', actions: ['link', 'unlink'] })
    expect(await targets()).toMatchObject({
      kind: 'm17-reflectors',
      reflectors: [...DEMO_M17_REFLECTORS],
      current: { reflector: 'M17-DEMO', module: 'C' },
    })
    expect(DEMO_M17_REFLECTORS.length).toBeGreaterThanOrEqual(3)
    expect(raw.providers[2].state.gateway).toMatchObject({ action: 'linking', reason: 'established' })
    // The default hotspot has no M17 provider, as before.
    expect((await demoLinksResponse('GET', '/api/v1/links', QUIET)!.json()).providers).toHaveLength(2)
  })

  it('links after a restart of about three seconds, and the stream says so', async () => {
    const r = post('m17', { action: 'link', target: 'm17-xor a' })
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ applied: true, report: { restarted: ['m17-gateway'], restart_errors: [] } })
    // Saved at once: the config has it before m17-gateway reports it.
    expect((await targets()).current).toEqual({ reflector: 'M17-XOR', module: 'A' })
    expect(link(QUIET)).toMatchObject({ action: 'linking', reason: 'startup', reflector: 'M17-XOR', module: 'A' })
    const ready = QUIET + DEMO_M17_RESTART_MS
    expect(link(ready - 1)?.reason).toBe('startup')
    expect(link(ready)).toMatchObject({ action: 'linking', reason: 'established', reflector: 'M17-XOR', module: 'A' })
    expect(decodeSnapshot(withDemoM17Link(m17SnapshotAt(ready), ready)).m17_gateway?.reflector).toBe('M17-XOR')
    // A chosen link doesn't follow the scenario's relinking spell.
    expect(link(at(120) + LOOP)?.action).toBe('linking')
    setDemoHotspot('m17')
    expect(demoEvents(demoSnapshot(ready - 1), demoSnapshot(ready)).map((e) => e.name)).toContain('link')
  })

  it('unlinks: m17-gateway stops, then reports no link', async () => {
    expect(await post('m17', { action: 'unlink' }).json()).toMatchObject({ applied: true })
    expect(link(QUIET)).toMatchObject({ action: 'unlinked', reason: 'shutdown' })
    expect(link(QUIET + DEMO_M17_RESTART_MS)).toBeUndefined()
    expect((await targets()).current).toEqual({ reflector: null, module: null })
  })

  it('refuses what a hotspot refuses, and changes nothing', async () => {
    for (const target of ['M17-XOR', 'M17-XOR A B', '', 'M17-XOR 1', 'M17-XOR AB', 'M17-NOPE A']) {
      expect(post('m17', { action: 'link', target }).status, target).toBe(422)
    }
    expect(post('m17', { action: 'link' }).status).toBe(422)
    expect((await post('m17', { action: 'link', target: 'm17-nope a' }).json()).error).toContain("M17-NOPE isn't in the M17 reflector list")
    expect(post('m17', 'not json').status).toBe(400)
    expect(post('m17', { action: 'jump' }).status).toBe(400)
    expect(post('ysf', { action: 'unlink' }).status).toBe(409)
    expect(post('dmr', { action: 'unlink', slot: 2 }).status).toBe(409)
    expect(post('dstar', { action: 'unlink' }).status).toBe(404)
    expect(demoLinksResponse('PUT', '/api/v1/links/m17', QUIET, undefined, 'm17')).toBeUndefined()
    expect(link(QUIET)).toMatchObject({ reason: 'established', reflector: 'M17-DEMO', module: 'C' })
  })

  it('opens without the reflector list, or with the link refused', async () => {
    setDemoM17Variant('no-list')
    expect(await targets()).toMatchObject({ reflectors: [], current: { reflector: 'M17-DEMO', module: 'C' } })
    expect(post('m17', { action: 'link', target: 'M17-XOR A' }).status).toBe(503)
    // Unlinking needs no list.
    expect(post('m17', { action: 'unlink' }).status).toBe(200)
    resetDemoM17Links()
    setDemoM17Variant('failed')
    expect(link(QUIET)).toMatchObject({ action: 'failed', reason: 'rejected', reflector: 'M17-DEMO', module: 'C' })
    // Linking elsewhere is the way out.
    post('m17', { action: 'link', target: 'M17-M17 C' })
    expect(link(QUIET + DEMO_M17_RESTART_MS)).toMatchObject({ reason: 'established', reflector: 'M17-M17' })
    setDemoM17Variant('anything else')
    resetDemoM17Links()
    expect(link(QUIET)?.action).toBe('linking')
  })
})

describe('a request while an M17 call is on air', () => {
  /** A clock that `sleep` moves, so a hold runs without waiting. */
  const clock = (start: number) => {
    let now = start
    return { now: () => now, sleep: async (ms: number) => void (now += ms) }
  }

  it('is held until the call ends', async () => {
    expect(demoM17OnAir(QUIET)).toBe(false)
    expect(demoM17OnAir(ON_AIR)).toBe(true)
    const c = clock(ON_AIR)
    expect(await demoM17Hold(c.now, undefined, c.sleep)).toBeUndefined()
    expect(c.now()).toBeGreaterThan(ON_AIR)
    expect(demoM17OnAir(c.now())).toBe(false)
    expect(demoM17OnAir(c.now() - DEMO_M17_POLL_MS)).toBe(true)
    // Nothing on air: not held at all.
    const quiet = clock(QUIET)
    expect(await demoM17Hold(quiet.now, undefined, quiet.sleep)).toBeUndefined()
    expect(quiet.now()).toBe(QUIET)
  })

  it('is refused as busy when the call outlasts the hold', async () => {
    let slept = 0
    const r = await demoM17Hold(() => ON_AIR, undefined, async (ms) => void (slept += ms))
    expect(slept).toBe(DEMO_M17_HOLD_MS)
    expect(r?.status).toBe(409)
    expect(await r?.json()).toMatchObject({ applied: false, busy: ['M17'] })
  })

  it('changes nothing once the page stops waiting', async () => {
    const stop = new AbortController()
    const c = clock(ON_AIR)
    const held = demoM17Hold(c.now, stop.signal, async (ms) => {
      await c.sleep(ms)
      stop.abort()
    })
    await expect(held).rejects.toMatchObject({ name: 'AbortError' })
    expect(link(c.now())).toMatchObject({ reflector: 'M17-DEMO', module: 'C' })
  })

  it('holds only a signed-in M17 change on the M17 hotspot', async () => {
    const busy = () => ON_AIR
    const never = new AbortController()
    never.abort()
    // Not held: answered at once, whatever the signal says.
    expect(await demoHold('POST', '/api/v1/links/m17', never.signal, busy)).toBeUndefined()
    setDemoHotspot('m17')
    expect(await demoHold('GET', '/api/v1/links', never.signal, busy)).toBeUndefined()
    expect(await demoHold('POST', '/api/v1/links/ysf', never.signal, busy)).toBeUndefined()
    setDemoAuth('signed-out')
    expect(await demoHold('POST', '/api/v1/links/m17', never.signal, busy)).toBeUndefined()
    expect(demoResponse('POST', '/api/v1/links/m17', ON_AIR, '{"action":"unlink"}').status).toBe(401)
    setDemoAuth('signed-in')
    await expect(demoHold('post', '/api/v1/links/m17', never.signal, busy)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('the installed demo', () => {
  it('answers the M17 hotspot\'s link requests through fetch', async () => {
    vi.stubGlobal('fetch', vi.fn())
    vi.stubGlobal('EventSource', class {})
    vi.useFakeTimers({ now: QUIET })
    try {
      window.history.replaceState(null, '', '/?demo-m17=failed')
      installDemo()
      const list = decodeLinks(await (await fetch('/api/v1/links')).json())
      expect(list.find((p) => p.mode === 'm17')?.how).toBe('restart')
      expect(demoSnapshot(QUIET).m17_gateway?.action).toBe('failed')
      const r = await fetch('/api/v1/links/m17', { method: 'POST', body: JSON.stringify({ action: 'link', target: 'M17-XOR A' }) })
      expect(await r.json()).toMatchObject({ applied: true })
      expect(demoSnapshot(QUIET + DEMO_M17_RESTART_MS).m17_gateway).toMatchObject({ reason: 'established', reflector: 'M17-XOR', module: 'A' })
      // During a call the answer comes only once the call has ended.
      vi.setSystemTime(ON_AIR)
      let answered = false
      const held = fetch('/api/v1/links/m17', { method: 'POST', body: JSON.stringify({ action: 'unlink' }) }).then((res) => {
        answered = true
        return res.json()
      })
      await vi.advanceTimersByTimeAsync(DEMO_M17_POLL_MS * 2)
      expect(answered).toBe(false)
      expect(demoSnapshot(Date.now()).m17_gateway?.reflector).toBe('M17-XOR')
      await vi.advanceTimersByTimeAsync(M17_SCRIPT[0]!.dur * 1000)
      expect(await held).toMatchObject({ applied: true })
      expect(demoM17OnAir(Date.now())).toBe(false)
      expect(demoSnapshot(Date.now()).m17_gateway).toMatchObject({ action: 'unlinked' })
    } finally {
      vi.useRealTimers()
      document.getElementById('ferrospot-demo-build')?.remove()
    }
  })
})
