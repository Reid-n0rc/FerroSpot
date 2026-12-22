// Program your radio (#439): the facts, each only when known.
import { describe, expect, it } from 'vitest'
import type { Call } from '../feed.ts'
import { programSections, programSlots, slotsText, type ProgramSection, type ProgramSnapshot } from './program.ts'

const SIMPLEX = { rx_frequency_hz: 438_750_000, tx_frequency_hz: 438_750_000, duplex: false }
const DUPLEX = { rx_frequency_hz: 438_650_000, tx_frequency_hz: 433_650_000, duplex: true }
const dmr = (slots: number[], color_code = 1) => ({ dmr_id: 1234567, modem: 'serial', dmr: { color_code, slots, networks: [] } })

const call = (slot: number, to: string, mode = 'DMR'): Call => ({
  mode,
  source: 'network',
  slot,
  from: 'N0CALL',
  to,
  started: '2026-12-20T12:00:00Z',
  state: 'end',
})

const snap = (over: Partial<ProgramSnapshot> = {}): ProgramSnapshot => ({ last_heard: [], ...over })

/** label → value (detail) of one section. */
function facts(sections: ProgramSection[], id: ProgramSection['id']): Record<string, string> {
  const sec = sections.find((s) => s.id === id)
  return Object.fromEntries((sec?.facts ?? []).map((f) => [f.label, f.detail ? `${f.value} (${f.detail})` : f.value]))
}

describe('the radio side', () => {
  it('is the same frequency both ways on simplex, with no offset', () => {
    const s = programSections(snap({ radio: SIMPLEX }))
    expect(facts(s, 'radio')).toEqual({
      'Your radio receives': '438.750 MHz',
      'Your radio transmits': '438.750 MHz',
      Offset: 'None',
    })
    expect(s[0]?.note).toBe('Simplex: your radio receives and transmits on the same frequency, with no offset.')
  })

  it("swaps the hotspot's frequencies on duplex: the radio transmits where the hotspot receives", () => {
    const s = programSections(snap({ radio: DUPLEX }))
    expect(facts(s, 'radio')).toEqual({
      'Your radio receives': '433.650 MHz',
      'Your radio transmits': '438.650 MHz',
      Offset: '+5.000 MHz',
    })
    expect(s[0]?.note).toBe(
      "Duplex: your radio transmits on the hotspot's receive frequency and receives on its transmit frequency.",
    )
  })

  it('says split frequency for a simplex hotspot on two frequencies, with a negative offset', () => {
    const s = programSections(snap({ radio: { rx_frequency_hz: 433_650_000, tx_frequency_hz: 438_650_000, duplex: false } }))
    expect(facts(s, 'radio')).toMatchObject({ 'Your radio receives': '438.650 MHz', Offset: '−5.000 MHz' })
    expect(s[0]?.note).toBe(
      "Split frequency: your radio transmits on the hotspot's receive frequency and receives on its transmit frequency.",
    )
  })
})

describe('timeslots', () => {
  it("uses the config's slots: TS2 on simplex, both on duplex", () => {
    expect(facts(programSections(snap({ radio: SIMPLEX, station: dmr([2]) })), 'dmr')).toMatchObject({
      'Colour code': '1',
      Timeslot: 'TS2 (Simplex hotspot: set every channel to this slot.)',
    })
    expect(facts(programSections(snap({ radio: DUPLEX, station: dmr([2, 1], 7) })), 'dmr')).toMatchObject({
      'Colour code': '7',
      Timeslot: 'TS1 and TS2 (Duplex hotspot: both slots work.)',
    })
  })

  it('falls back to the rule while DMR is on without its settings, and to nothing while it is off', () => {
    const on = { DMR: { enabled: true } }
    expect(programSlots(snap({ radio: SIMPLEX, modes: on }))).toEqual([2])
    expect(programSlots(snap({ radio: DUPLEX, modes: on }))).toEqual([1, 2])
    expect(programSlots(snap({ modes: on }))).toBeUndefined()
    expect(programSlots(snap({ radio: DUPLEX, modes: { DMR: { enabled: false } } }))).toBeUndefined()
    expect(programSlots(snap({ radio: DUPLEX }))).toBeUndefined()
    expect(programSlots(snap({ radio: DUPLEX, station: dmr([]), modes: on }))).toEqual([1, 2])
    // Without its settings there is no colour code to show.
    expect(Object.keys(facts(programSections(snap({ radio: SIMPLEX, modes: on })), 'dmr'))).toEqual([
      'Timeslot',
      'Admit criteria',
    ])
  })

  it('words one or two slots', () => {
    expect(slotsText([1])).toBe('TS1')
    expect(slotsText([1, 2])).toBe('TS1 and TS2')
    expect(slotsText([])).toBe('TS0')
  })
})

describe('talkgroups', () => {
  it('lists the talkgroups heard, newest first, per slot in use', () => {
    const s = programSections(
      snap({
        radio: SIMPLEX,
        station: dmr([2]),
        last_heard: [call(2, 'TG 313136'), call(2, 'TG 91'), call(1, 'TG 3100'), call(2, 'TG 9', 'YSF')],
      }),
    )
    expect(facts(s, 'dmr')).toEqual({
      'Colour code': '1',
      Timeslot: 'TS2 (Simplex hotspot: set every channel to this slot.)',
      'Talkgroups on TS2': 'Heard: TG 313136, TG 91',
      'Admit criteria': 'Colour code',
    })
    expect(s.find((x) => x.id === 'dmr')?.facts.find((f) => f.id === 'tg2')?.wide).toBe(true)
    expect(s.find((x) => x.id === 'dmr')?.note).toMatch(/set Admit criteria to Colour code .* RX group list/)
  })

  it('leaves out a slot nothing was heard on', () => {
    const s = programSections(snap({ radio: DUPLEX, station: dmr([1, 2]), last_heard: [call(1, 'TG 91')] }))
    expect(facts(s, 'dmr')).toMatchObject({ 'Talkgroups on TS1': 'Heard: TG 91' })
    expect(facts(s, 'dmr')).not.toHaveProperty('Talkgroups on TS2')
  })
})

describe('what is left out', () => {
  it('has nothing before the hotspot says anything', () => {
    expect(programSections(undefined)).toEqual([])
    expect(programSections(snap())).toEqual([])
  })

  it('shows only the sections and facts it knows', () => {
    const s = programSections(snap({ radio: SIMPLEX }))
    expect(s.map((x) => x.id)).toEqual(['radio'])
    // DMR on, nothing heard yet: no talkgroup rows.
    const d = programSections(snap({ station: dmr([2]) }))
    expect(Object.keys(facts(d, 'dmr'))).toEqual(['Colour code', 'Timeslot', 'Admit criteria'])
  })
})
