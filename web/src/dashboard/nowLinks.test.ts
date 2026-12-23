import { describe, expect, it } from 'vitest'
import type { Provider, SlotCapability } from '../links/api.ts'
import {
  earlierRows,
  linkChanges,
  linkRowCount,
  linkRows,
  rowText,
  settledMap,
  type LinksKnown,
  type NowLinksSnapshot,
} from './nowLinks.ts'

const on = { enabled: true }
const off = { enabled: false }

/** DMR duplex on BM and YSF, both on; the gateway running. */
function snap(over: Partial<NowLinksSnapshot> = {}): NowLinksSnapshot {
  return {
    modes: { DMR: on, YSF: on },
    station: {
      dmr_id: 1234567,
      modem: 'serial',
      dmr: { color_code: 1, slots: [1, 2], networks: [{ name: 'BM', enabled: true }] },
    },
    dmr_networks: { BM: { action: 'linking', state: 'logged_in', since: '2026-12-22T00:00:00Z' } },
    ysf_gateway: { action: 'linking', reason: 'established', reflector: 'US-KCWide', since: '2026-12-22T00:00:00Z' },
    services: { 'ysf-gateway': '2026-12-22T00:00:00Z' },
    ...over,
  }
}

function dmr(slots: Provider['slots'], selected: Record<number, number> = {}, read = true): Provider {
  return {
    mode: 'dmr',
    callMode: 'DMR',
    how: 'live',
    actions: ['link', 'unlink'],
    slots,
    selected,
    ...(read && { statics: { network: 'BM', fetchedAt: 0 } }),
  }
}

type Groups = { talkgroup: number; name?: string }[]
type Lists = Pick<SlotCapability, 'dynamic' | 'timed' | 'autoStatic'>

/** A slot as the server sends it when the profile was read: the statics
 * and the other three lists (empty unless given). Pass `{}` for a slot
 * whose other lists didn't come. */
const slot = (n: number, statics: Groups = [], lists: Lists = { dynamic: [], timed: [], autoStatic: [] }) => ({
  slot: n,
  how: 'live' as const,
  ranges: [],
  statics,
  ...lists,
})

const loaded = (...providers: Provider[]): LinksKnown => ({ state: 'loaded', providers })

const texts = (s: NowLinksSnapshot | undefined, k: LinksKnown) => linkRows(s, k).map(rowText)

describe('Now card links', () => {
  it('has one row per DMR slot and one for YSF, the set talkgroup first, then the statics', () => {
    const k = loaded(
      dmr(
        [
          slot(1, [{ talkgroup: 3100, name: 'USA' }]),
          slot(2, [{ talkgroup: 312752 }, { talkgroup: 91, name: 'World' }, { talkgroup: 3100 }]),
        ],
        { 2: 3100 },
      ),
    )
    const rows = linkRows(snap(), k)
    expect(rows.map((r) => r.label)).toEqual(['DMR TS1', 'DMR TS2', 'YSF'])
    // 3100 is set and static: once.
    expect(rows[1]?.value).toEqual({
      kind: 'talkgroups',
      shown: [{ tg: 3100 }, { tg: 312752 }],
      more: 1,
    })
    expect(rows.map(rowText)).toEqual([
      'DMR slot 1: TG 3100 USA',
      'DMR slot 2: TG 3100, TG 312752 and 1 more',
      'YSF: US-KCWide',
    ])
  })

  it('names the set talkgroup from the statics when it is one, with no repeat', () => {
    const k = loaded(dmr([slot(2, [{ talkgroup: 91, name: 'World' }])], { 2: 91 }))
    const s = snap({ station: { dmr_id: 1, modem: 'serial', dmr: { color_code: 1, slots: [2], networks: [] } } })
    expect(texts(s, k)).toEqual(['DMR slot 2: TG 91 World', 'YSF: US-KCWide'])
  })

  it('says Not linked only when statics, dynamic, timed and auto-static were all read and are empty, else Not reported (decision 105)', () => {
    expect(texts(snap({ modes: { DMR: on } }), loaded(dmr([slot(1), slot(2)])))).toEqual([
      'DMR slot 1: Not linked',
      'DMR slot 2: Not linked',
    ])
    // The profile was read, but a slot's other lists didn't come: unknown.
    expect(texts(snap({ modes: { DMR: on } }), loaded(dmr([slot(1, [], {}), slot(2, [], { dynamic: [], timed: [] })])))).toEqual([
      'DMR slot 1: Not reported',
      'DMR slot 2: Not reported',
    ])
    expect(texts(snap({ modes: { DMR: on } }), loaded(dmr([slot(1, [], {}), slot(2, [], {})], {}, false)))).toEqual([
      'DMR slot 1: Not reported',
      'DMR slot 2: Not reported',
    ])
    expect(texts(snap({ modes: { DMR: on } }), { state: 'unknown' })).toEqual([
      'DMR slot 1: Not reported',
      'DMR slot 2: Not reported',
    ])
    // A set talkgroup is known even when BrandMeister wasn't read.
    expect(texts(snap({ modes: { DMR: on } }), loaded(dmr([slot(1), slot(2)], { 1: 9 }, false)))[0]).toBe(
      'DMR slot 1: TG 9',
    )
  })

  it('counts a dynamic or auto-static talkgroup as linked, with no statics', () => {
    const none = { dynamic: [], timed: [], autoStatic: [] }
    const k = loaded(
      dmr([slot(1, [], { ...none, dynamic: [{ talkgroup: 3100, name: 'USA' }] }), slot(2, [], { ...none, autoStatic: [{ talkgroup: 91 }] })]),
    )
    expect(texts(snap({ modes: { DMR: on } }), k)).toEqual(['DMR slot 1: TG 3100 USA', 'DMR slot 2: TG 91'])
    expect(linkRows(snap({ modes: { DMR: on } }), k).map((r) => r.settled)).toEqual(['TG 3100', 'TG 91'])
  })

  it('orders the set talkgroup, dynamics, timed, statics, then auto-statics, no repeats', () => {
    const k = loaded(
      dmr(
        [
          slot(2, [{ talkgroup: 91 }, { talkgroup: 3100 }], {
            dynamic: [{ talkgroup: 3100, name: 'USA' }],
            timed: [{ talkgroup: 310 }],
            autoStatic: [{ talkgroup: 98 }],
          }),
        ],
        { 2: 9 },
      ),
    )
    const s = snap({ modes: { DMR: on }, station: { dmr_id: 1, modem: 'serial', dmr: { color_code: 1, slots: [2], networks: [] } } })
    expect(linkRows(s, k)[0]?.value).toEqual({ kind: 'talkgroups', shown: [{ tg: 9 }, { tg: 3100, name: 'USA' }], more: 3 })
    expect(texts(s, k)).toEqual(['DMR slot 2: TG 9, TG 3100 USA and 3 more'])
  })

  it('reads Checking… until the links API first answers, busy', () => {
    const rows = linkRows(snap(), { state: 'checking' })
    expect(rows[0]?.value).toEqual({ kind: 'muted', text: 'Checking…', busy: true })
    // YSF comes from the snapshot at once.
    expect(rows.map(rowText)[2]).toBe('YSF: US-KCWide')
  })

  it('shows only enabled modes, and no block without modes or with none on', () => {
    expect(linkRows(snap({ modes: { DMR: off, YSF: on } }), { state: 'checking' }).map((r) => r.id)).toEqual(['ysf'])
    expect(linkRows(snap({ modes: undefined }), { state: 'checking' })).toEqual([])
    expect(linkRows(undefined, { state: 'checking' })).toEqual([])
    expect(linkRows(snap({ modes: { DMR: off, YSF: off, P25: on } }), { state: 'checking' })).toEqual([])
  })

  it('falls back to the provider slots, then duplex, without the config', () => {
    const s = snap({ station: undefined, modes: { DMR: on } })
    expect(linkRows(s, loaded(dmr([slot(2)]))).map((r) => r.id)).toEqual(['dmr-2'])
    expect(linkRows(s, { state: 'checking' }).map((r) => r.id)).toEqual(['dmr-1', 'dmr-2'])
  })

  it('shows a failed login in place of the talkgroups when every network fails, else on its own row', () => {
    const failed = { action: 'failed', state: 'failed', reason: 'auth', since: '' }
    const k = loaded(dmr([slot(1, [{ talkgroup: 9 }]), slot(2)]))
    const all = linkRows(snap({ modes: { DMR: on }, dmr_networks: { BM: failed } }), k)
    expect(all.map((r) => [r.label, r.value])).toEqual([
      ['DMR TS1', { kind: 'chip', tone: 'error', text: 'Auth failed' }],
      ['DMR TS2', { kind: 'chip', tone: 'error', text: 'Auth failed' }],
    ])
    const station = snap().station!
    const two = snap({
      modes: { DMR: on },
      station: { ...station, dmr: { ...station.dmr!, networks: [{ name: 'BM', enabled: true }, { name: 'TGIF', enabled: true }, { name: 'Off', enabled: false }] } },
      dmr_networks: { BM: snap().dmr_networks!.BM!, TGIF: { ...failed, reason: 'login' }, Off: failed },
    })
    expect(texts(two, k)).toEqual(['DMR slot 1: TG 9', 'DMR slot 2: Not linked', 'DMR TGIF: Login failed'])
    // Without the config's list, the reported networks count.
    expect(texts(snap({ modes: { DMR: on }, station: undefined, dmr_networks: { BM: failed } }), { state: 'checking' })).toEqual([
      'DMR slot 1: Auth failed',
      'DMR slot 2: Auth failed',
    ])
  })

  it('words the YSF states as Networks does, with tone only where it needs a look', () => {
    const ysf = (g: NowLinksSnapshot['ysf_gateway'], over: Partial<NowLinksSnapshot> = {}) =>
      linkRows(snap({ modes: { YSF: on }, ysf_gateway: g, ...over }), { state: 'checking' })[0]?.value
    const at = { since: '' }
    expect(ysf({ action: 'linking', reflector: 'FCS00290', ...at })).toEqual({ kind: 'muted', text: 'Linking to FCS00290' })
    expect(ysf({ action: 'relinking', reflector: 'X', ...at })).toEqual({ kind: 'chip', tone: 'warn', text: 'Relinking to X' })
    expect(ysf({ action: 'failed', ...at })).toEqual({ kind: 'chip', tone: 'error', text: 'Link failed' })
    expect(ysf({ action: 'unlinked', reason: 'timer', ...at })).toEqual({ kind: 'muted', text: 'Not linked' })
    expect(ysf({ action: 'odd', ...at })).toEqual({ kind: 'muted', text: 'Not reported' })
    expect(ysf(undefined, { ysf_link: 'US-KCWide' })).toEqual({ kind: 'target', target: 'US-KCWide' })
    expect(ysf(undefined)).toEqual({ kind: 'muted', text: 'Not linked' })
    expect(ysf(undefined, { services: {} })).toEqual({ kind: 'muted', text: 'Not reported' })
  })

  it('announces a changed target or link state only, after a baseline', () => {
    const k = loaded(dmr([slot(1), slot(2, [{ talkgroup: 3100 }])]))
    const first = settledMap(new Map(), linkRows(snap(), k))
    // Same values again (a reconnect replaying them): nothing.
    expect(linkChanges(first, linkRows(snap(), k))).toEqual([])
    // Linking says nothing and keeps the last settled value.
    const linking = linkRows(snap({ ysf_gateway: { action: 'linking', reflector: 'US-KCWide', since: '' } }), k)
    expect(linkChanges(first, linking)).toEqual([])
    expect(settledMap(first, linking).get('ysf')).toBe('US-KCWide')
    // A name filling in isn't a change.
    const named = loaded(dmr([slot(1), slot(2, [{ talkgroup: 3100, name: 'USA' }])]))
    expect(linkChanges(first, linkRows(snap(), named))).toEqual([])
    // Checking isn't settled.
    expect(linkChanges(first, linkRows(snap(), { state: 'checking' }))).toEqual([])
    const moved = linkRows(
      snap({ ysf_gateway: { action: 'unlinked', since: '' } }),
      loaded(dmr([slot(1, [{ talkgroup: 9 }]), slot(2, [{ talkgroup: 3100 }])])),
    )
    expect(linkChanges(first, moved)).toEqual(['DMR slot 1 linked to TG 9', 'YSF not linked'])
  })

  it('sizes the phone’s Before that list by the link rows, down to two', () => {
    expect(linkRowCount(snap())).toBe(3)
    expect(linkRowCount(snap({ modes: { YSF: on } }))).toBe(1)
    expect(linkRowCount(snap({ station: undefined, modes: { DMR: on } }))).toBe(2)
    expect(linkRowCount(undefined)).toBe(0)
    expect(earlierRows('compact', 3)).toBe(3)
    expect(earlierRows('compact', 2)).toBe(4)
    expect(earlierRows('compact', 1)).toBe(5)
    expect(earlierRows('compact', 0)).toBe(5)
    expect(earlierRows('compact', 5)).toBe(2)
    expect(earlierRows('full', 3)).toBe(3)
  })
})
