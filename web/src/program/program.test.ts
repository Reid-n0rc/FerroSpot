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

const REVERSE = (tx: string, rx: string) =>
  `The hotspot is the other end of the link, so its own numbers are the reverse: it transmits on ${tx} MHz and listens on ${rx} MHz. The Radio card and Settings show those as the hotspot's TX and RX.`

describe('the radio side', () => {
  // The three cases of the UI criteria (#439, line 7), in full, so nobody has to work out the swap again.
  it('hotspot TX 433.800 · RX 438.800: the radio receives 433.800, transmits 438.800, +5.000 above', () => {
    const s = programSections(snap({ radio: { rx_frequency_hz: 438_800_000, tx_frequency_hz: 433_800_000, duplex: true } }))
    expect(facts(s, 'radio')).toEqual({
      'Your radio receives': '433.800 MHz',
      'Your radio transmits': '438.800 MHz',
      Offset: '+5.000 MHz (Transmit is 5.000 MHz above receive.)',
    })
    expect(s[0]?.note).toBe(REVERSE('433.800', '438.800'))
    expect(s[0]?.facts.map((f) => [f.id, !!f.wide, !!f.mono])).toEqual([
      ['rx', false, true],
      ['tx', false, true],
      ['offset', true, true],
    ])
  })

  it('hotspot TX 438.800 · RX 433.800: the radio receives 438.800, transmits 433.800, −5.000 below', () => {
    const s = programSections(snap({ radio: { rx_frequency_hz: 433_800_000, tx_frequency_hz: 438_800_000, duplex: false } }))
    expect(facts(s, 'radio')).toEqual({
      'Your radio receives': '438.800 MHz',
      'Your radio transmits': '433.800 MHz',
      Offset: '−5.000 MHz (Transmit is 5.000 MHz below receive.)',
    })
    // The same note for a duplex hotspot and a simplex one on two frequencies.
    expect(s[0]?.note).toBe(REVERSE('438.800', '433.800'))
  })

  it('438.800 simplex: one frequency both ways, offset None, no reverse note', () => {
    const s = programSections(snap({ radio: { rx_frequency_hz: 438_800_000, tx_frequency_hz: 438_800_000, duplex: false } }))
    expect(facts(s, 'radio')).toEqual({
      'Your radio receives': '438.800 MHz',
      'Your radio transmits': '438.800 MHz',
      Offset: 'None',
    })
    expect(s[0]?.note).toBe('Simplex: your radio receives and transmits on the same frequency, with no offset.')
  })

  it('shows the frequencies exactly as configured, never rounded', () => {
    const s = programSections(snap({ radio: { rx_frequency_hz: 438_806_250, tx_frequency_hz: 438_812_500, duplex: false } }))
    expect(facts(s, 'radio')).toEqual({
      'Your radio receives': '438.8125 MHz',
      'Your radio transmits': '438.80625 MHz',
      Offset: '−0.00625 MHz (Transmit is 0.00625 MHz below receive.)',
    })
    expect(s[0]?.note).toBe(REVERSE('438.8125', '438.80625'))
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
    expect(s.find((x) => x.id === 'dmr')?.note).toBe(
      "In each channel for this hotspot, set Admit criteria to Colour code and put the talkgroups above in the channel's RX group list (receive group list). The radio stays silent for a talkgroup that isn't on that list.",
    )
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
    // So the advice doesn't point at talkgroups above: there are none.
    expect(d.find((x) => x.id === 'dmr')?.note).toBe(
      "In each channel for this hotspot, set Admit criteria to Colour code and put the talkgroups you use in the channel's RX group list (receive group list). The radio stays silent for a talkgroup that isn't on that list.",
    )
  })
})
