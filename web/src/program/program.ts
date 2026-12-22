// *Program your radio* (#439, docs/ux.md "Program your radio"): what a radio
// needs to talk through this hotspot, gathered in one sheet (finding 31 of
// docs/research/hotspot-usability-2026.md). Pure and unit-tested; built only
// from what the web already has: the live snapshot (frequencies, duplex,
// colour code, slots, talkgroups heard). A fact that isn't known is left out,
// never shown as "N/A".
import { callsOf, type Snapshot } from '../feed.ts'
import { t } from '../i18n/index.ts'
import { exactMhz, radioOffset, slotTalkgroups } from '../radioPills.ts'

export interface ProgramFact {
  id: string
  label: string
  value: string
  detail?: string
  /** Long values (talkgroup lists, the offset in words) take the whole row. */
  wide?: boolean
  /** Figures to match against the programming software: the Radio card's
   * mono digits, never translated. */
  mono?: boolean
}

export interface ProgramSection {
  id: 'radio' | 'dmr'
  title: string
  facts: ProgramFact[]
  note?: string
}

/** The snapshot fields the sheet reads. */
export const PROGRAM_FIELDS = ['radio', 'station', 'modes', 'last_heard'] as const
export type ProgramSnapshot = Pick<Snapshot, (typeof PROGRAM_FIELDS)[number]>

const freq = (hz: number) => t('program.radio.mhz', { mhz: exactMhz(hz) })

/** The radio's side: it receives where the hotspot transmits and transmits
 * where the hotspot receives. On simplex the two are the same. The offset is
 * the radio's (transmit minus receive), with its direction in words. */
function radioSection(s: ProgramSnapshot): ProgramSection | undefined {
  const r = s.radio
  if (!r) return undefined
  const facts: ProgramFact[] = [
    { id: 'rx', label: t('program.radio.receives'), value: freq(r.tx_frequency_hz), mono: true },
    { id: 'tx', label: t('program.radio.transmits'), value: freq(r.rx_frequency_hz), mono: true },
  ]
  const title = t('program.radio.title')
  const offset = radioOffset(r)
  if (!offset) {
    facts.push({ id: 'offset', label: t('program.radio.offset'), value: t('program.radio.noOffset'), wide: true })
    return { id: 'radio', title, facts, note: t('program.radio.simplex') }
  }
  facts.push({
    id: 'offset',
    label: t('program.radio.offset'),
    value: t('program.radio.mhz', { mhz: offset.mhz }),
    detail: offset.words,
    wide: true,
    mono: true,
  })
  const hotspot = { tx: exactMhz(r.tx_frequency_hz), rx: exactMhz(r.rx_frequency_hz) }
  return { id: 'radio', title, facts, note: t('program.radio.reverse', hotspot) }
}

const enabled = (s: ProgramSnapshot, mode: string) => s.modes?.[mode]?.enabled === true

/** The time slots a radio can use: the config's, else the rule (a duplex
 * hotspot carries both, a simplex one TS2). Undefined while DMR is off. */
export function programSlots(s: ProgramSnapshot): number[] | undefined {
  const dmr = s.station?.dmr
  if (dmr?.slots.length) return [...dmr.slots].sort((a, b) => a - b)
  if (!dmr && !enabled(s, 'DMR')) return undefined
  if (!s.radio) return undefined
  return s.radio.duplex ? [1, 2] : [2]
}

/** `TS2`, or `TS1 and TS2`. */
export function slotsText(slots: readonly number[]): string {
  const [a, b] = slots
  if (b === undefined) return t('program.dmr.slotValue', { slot: a ?? 0 })
  return t('program.dmr.slotPair', { a: a ?? 0, b })
}

function dmrSection(s: ProgramSnapshot): ProgramSection | undefined {
  const slots = programSlots(s)
  const cc = s.station?.dmr?.color_code
  if (!slots && cc === undefined) return undefined
  const facts: ProgramFact[] = []
  if (cc !== undefined) facts.push({ id: 'cc', label: t('program.dmr.colourCode'), value: String(cc) })
  if (slots) {
    facts.push({
      id: 'slots',
      label: t('program.dmr.slot'),
      value: slotsText(slots),
      detail: slots.length === 1 ? t('program.dmr.slotSimplex') : t('program.dmr.slotDuplex'),
    })
    const heard = slotTalkgroups(callsOf(s))
    for (const slot of slots) {
      const recent = heard.find((h) => h.slot === slot)?.talkgroups ?? []
      if (recent.length) {
        const list = recent.map((tg) => t('program.dmr.tg', { tg })).join(', ')
        facts.push({
          id: `tg${slot}`,
          label: t('program.dmr.talkgroups', { slot }),
          value: t('program.dmr.heard', { list }),
          wide: true,
        })
      }
    }
  }
  facts.push({ id: 'admit', label: t('program.dmr.admit'), value: t('program.dmr.admitValue') })
  // The advice points at the talkgroup rows only when there are some.
  const listed = facts.some((f) => f.id.startsWith('tg'))
  const note = listed ? t('program.dmr.advice') : t('program.dmr.adviceYours')
  return { id: 'dmr', title: t('program.dmr.title'), facts, note }
}

/** The sheet's sections, in order; empty until the hotspot has said anything. */
export function programSections(s: ProgramSnapshot | undefined): ProgramSection[] {
  if (!s) return []
  return [radioSection(s), dmrSection(s)].filter((x): x is ProgramSection => !!x)
}
