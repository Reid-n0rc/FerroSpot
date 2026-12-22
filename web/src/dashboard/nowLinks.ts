// The Now card's Links block (#606): one line per enabled mode saying what
// it is linked to, so the first card answers "what traffic will I hear?".
// Networks keeps the detail. Pure functions, unit-tested (nowLinks.test.ts).
import type { Snapshot } from '../feed.ts'
import { t } from '../i18n/index.ts'
import type { Provider } from '../links/api.ts'
import { networkState } from '../status.ts'
import type { Tone } from '../status.ts'

/** The snapshot fields the block reads (its own feed slice, #35). */
export const NOW_LINKS_FIELDS = ['modes', 'station', 'dmr_networks', 'ysf_gateway', 'ysf_link', 'services'] as const
export type NowLinksSnapshot = Pick<Snapshot, (typeof NOW_LINKS_FIELDS)[number]>

/** What `/api/v1/links` has said: `checking` until it first answers,
 * `unknown` when it failed or this browser may not ask. */
export type LinksKnown = { state: 'checking' } | { state: 'unknown' } | { state: 'loaded'; providers: Provider[] }

export interface Talkgroup {
  tg: number
  name?: string
}

/** One row's value: talkgroups, a target, muted words, or a chip. */
export type LinkValue =
  | { kind: 'talkgroups'; shown: Talkgroup[]; more: number }
  | { kind: 'target'; target: string }
  | { kind: 'muted'; text: string; busy?: boolean }
  | { kind: 'chip'; tone: Tone; text: string }

export interface LinkRow {
  /** `dmr-1`, `dmr-2`, `dmr-net-<name>`, `ysf`. */
  id: string
  /** For the tag's hue. */
  mode: string
  /** Shown: `DMR TS1`. */
  label: string
  /** Spoken: `DMR slot 1`. */
  spoken: string
  value: LinkValue
  /** Linked state for announcements: the first target, `''` when not
   * linked, `undefined` while not settled (linking, unknown, checking). */
  settled?: string
}

/** At most this many talkgroups on a row, then `+n`. */
export const MAX_TALKGROUPS = 2

const notLinked = (): LinkValue => ({ kind: 'muted', text: t('dashboard.now.notLinked') })
const notReported = (): LinkValue => ({ kind: 'muted', text: t('dashboard.now.notReported') })

const tgText = (g: Talkgroup) => (g.name ? `TG ${g.tg} ${g.name}` : `TG ${g.tg}`)

/** A row's value in complete words, where the screen shortens it (`+2`). */
export function valueText(row: LinkRow): string {
  const v = row.value
  if (v.kind === 'talkgroups') {
    const list = v.shown.map(tgText).join(', ')
    return v.more > 0 ? t('dashboard.now.moreTalkgroups', { list, count: v.more }) : list
  }
  return v.kind === 'target' ? v.target : v.text
}

/** A row in words: `DMR slot 1: TG 3100 USA, TG 312752 and 2 more`. */
export const rowText = (row: LinkRow) => `${row.spoken}: ${valueText(row)}`

/** One DMR slot: FerroSpot's set talkgroup, then the statics, no repeats. */
function slotValue(slot: number, known: LinksKnown): { value: LinkValue; settled?: string } {
  if (known.state === 'checking') return { value: { kind: 'muted', text: t('dashboard.now.checking'), busy: true } }
  const provider = known.state === 'loaded' ? known.providers.find((p) => p.mode === 'dmr') : undefined
  const statics = provider?.slots.find((s) => s.slot === slot)?.statics ?? []
  const selected = provider?.selected[slot]
  const names = new Map(statics.map((s) => [s.talkgroup, s.name]))
  const all = [...new Set([...(selected === undefined ? [] : [selected]), ...statics.map((s) => s.talkgroup)])]
  if (all.length > 0) {
    const shown = all.slice(0, MAX_TALKGROUPS).map((tg) => {
      const name = names.get(tg)
      return name ? { tg, name } : { tg }
    })
    return { value: { kind: 'talkgroups', shown, more: all.length - shown.length }, settled: `TG ${all[0]}` }
  }
  // Empty is only "not linked" when the statics were read (decision 105).
  return provider?.statics ? { value: notLinked(), settled: '' } : { value: notReported() }
}

/** A failed DMR login's chip, in the Networks words. */
const loginChip = (reason: string | undefined): LinkValue => ({
  kind: 'chip',
  tone: 'error',
  text: reason === 'auth' ? 'Auth failed' : 'Login failed',
})

function dmrRows(s: NowLinksSnapshot, known: LinksKnown): LinkRow[] {
  const reports = s.dmr_networks ?? {}
  const configured = s.station?.dmr?.networks
  const enabled = configured ? configured.filter((n) => n.enabled).map((n) => n.name) : Object.keys(reports)
  const failed = enabled.flatMap((name) => {
    const link = Object.hasOwn(reports, name) ? reports[name] : undefined
    return link && networkState(link) === 'failed' ? [{ name, reason: link.reason }] : []
  })
  const allFailed = failed.length > 0 && failed.length === enabled.length ? failed[0] : undefined
  const provider = known.state === 'loaded' ? known.providers.find((p) => p.mode === 'dmr') : undefined
  const slots = s.station?.dmr?.slots ?? provider?.slots.map((x) => x.slot) ?? [1, 2]
  const rows: LinkRow[] = slots.map((slot) => {
    const base = { id: `dmr-${slot}`, mode: 'DMR', label: `DMR TS${slot}`, spoken: t('dashboard.now.dmrSlot', { slot }) }
    if (allFailed) return { ...base, value: loginChip(allFailed.reason) }
    return { ...base, ...slotValue(slot, known) }
  })
  if (!allFailed) {
    for (const { name, reason } of failed) {
      const label = `DMR ${name}`
      rows.push({ id: `dmr-net-${name}`, mode: 'DMR', label, spoken: label, value: loginChip(reason) })
    }
  }
  return rows
}

function ysfRow(s: NowLinksSnapshot): LinkRow {
  const base = { id: 'ysf', mode: 'YSF', label: 'YSF', spoken: 'YSF' }
  const link = s.ysf_gateway
  const target = (reflector: string): LinkRow => ({ ...base, value: { kind: 'target', target: reflector }, settled: reflector })
  if (!link) {
    if (s.ysf_link) return target(s.ysf_link)
    // An idle gateway is not linked; no gateway yet is not known.
    return s.services['ysf-gateway'] ? { ...base, value: notLinked(), settled: '' } : { ...base, value: notReported() }
  }
  const reflector = link.reflector || 'none'
  switch (link.action) {
    case 'linking':
      return link.reason === 'established' && link.reflector
        ? target(link.reflector)
        : { ...base, value: { kind: 'muted', text: t('dashboard.ysf.linking', { reflector }) } }
    case 'relinking':
      return { ...base, value: { kind: 'chip', tone: 'warn', text: t('dashboard.ysf.relinking', { reflector }) } }
    case 'unlinked':
      return { ...base, value: notLinked(), settled: '' }
    case 'failed':
      return { ...base, value: { kind: 'chip', tone: 'error', text: 'Link failed' }, settled: '' }
    default:
      return { ...base, value: notReported() }
  }
}

/** The block's rows in `MODE_ORDER`; empty when there's no block to draw:
 * no `modes` in the snapshot, or no enabled mode with a link target. */
export function linkRows(s: NowLinksSnapshot | undefined, known: LinksKnown): LinkRow[] {
  if (!s?.modes) return []
  const rows: LinkRow[] = []
  if (s.modes.DMR?.enabled) rows.push(...dmrRows(s, known))
  if (s.modes.YSF?.enabled) rows.push(ysfRow(s))
  return rows
}

/** About how many rows the block draws, from the config alone (it changes
 * rarely): what the phone's *Before that* gives up room for. */
export function linkRowCount(s: Pick<Snapshot, 'modes' | 'station'> | undefined): number {
  if (!s?.modes) return 0
  return (s.modes.DMR?.enabled ? (s.station?.dmr?.slots.length ?? 2) : 0) + (s.modes.YSF?.enabled ? 1 : 0)
}

/** The phone's *Before that* rows: 5, one fewer per link row past the first
 * (the health line's link items made room for one), at least 2 (UI criteria
 * line 27). At 360 x 740 a duplex DMR and YSF hotspot's 3 then still fit
 * under a caller with a name line. The desktop card keeps its 3. */
export const earlierRows = (variant: 'full' | 'compact', links: number) =>
  variant === 'full' ? 3 : Math.max(2, 6 - Math.max(links, 1))

/** What changed between two settled states, worded for the live region.
 * Rows not settled on either side say nothing: *Linking* waits for its
 * result, and a row that comes or goes isn't a link change. */
export function linkChanges(before: ReadonlyMap<string, string>, rows: readonly LinkRow[]): string[] {
  const out: string[] = []
  for (const r of rows) {
    if (r.settled === undefined) continue
    const old = before.get(r.id)
    if (old === undefined || old === r.settled) continue
    out.push(
      r.settled === ''
        ? t('dashboard.now.unlinkedAnnounce', { row: r.spoken })
        : t('dashboard.now.linkChanged', { row: r.spoken, target: r.settled }),
    )
  }
  return out
}

/** The settled values, keyed by row, for the next `linkChanges`. Rows not
 * settled now keep their last settled value, so *Linking* then back to the
 * same reflector says nothing. */
export function settledMap(before: ReadonlyMap<string, string>, rows: readonly LinkRow[]): Map<string, string> {
  const next = new Map(before)
  for (const r of rows) if (r.settled !== undefined) next.set(r.id, r.settled)
  return next
}
