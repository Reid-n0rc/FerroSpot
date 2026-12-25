import { describe, expect, it } from 'vitest'
import { DEMO_CAPABILITIES } from '../demo/scenario.ts'
import { M17_CAPABILITIES } from '../demo/m17.ts'
import type { Capability } from '../feed.ts'
import { cantRun, leftOut, onButCantRun, unavailable } from './modeSupport.ts'

const OK: Capability = { status: 'supported' }
const NO_FW: Capability = { status: 'unsupported_by_modem', radio: 'mmdvm', firmware: 'MMDVM_HS_Hat-v1.4.17', protocol: 2 }
const all = (c: Capability) => ({ DMR: c, YSF: c, 'D-Star': c, M17: c })

describe('unavailable', () => {
  it('names M17 on an MMDVM modem, and never P25, NXDN or POCSAG', () => {
    expect(unavailable(DEMO_CAPABILITIES)).toEqual([{ reason: 'm17', modes: ['M17'] }])
  })

  it('puts the three modes the SX1255 shield lacks on one line, in page order', () => {
    expect(unavailable(M17_CAPABILITIES)).toEqual([{ reason: 'sx1255', modes: ['DMR', 'YSF', 'D-Star'] }])
  })

  it('names the firmware when the modem reported it, and groups by it', () => {
    expect(unavailable({ ...all(OK), YSF: NO_FW, 'D-Star': NO_FW })).toEqual([
      { reason: 'firmwareNamed', modes: ['YSF', 'D-Star'], firmware: 'MMDVM_HS_Hat-v1.4.17' },
    ])
    expect(unavailable({ ...all(OK), DMR: NO_FW, YSF: { ...NO_FW, firmware: 'other' } })).toHaveLength(2)
  })

  it('says only that the firmware lacks it when its name is not known', () => {
    expect(unavailable({ ...all(OK), DMR: { status: 'unsupported_by_modem', radio: 'mmdvm' } })).toEqual([{ reason: 'firmware', modes: ['DMR'] }])
  })

  it('is empty when every mode can run, before any snapshot, and while the modem has not reported', () => {
    expect(unavailable(all(OK))).toEqual([])
    expect(unavailable(undefined)).toEqual([])
    expect(unavailable(all({ status: 'unknown' }))).toEqual([])
  })

  it('leaves out a reason it has no words for, so the switch stays', () => {
    const odd = { ...all(OK), DMR: { status: 'unsupported_by_software', needs: 'something_new' }, YSF: { status: 'unsupported_by_modem', radio: 'other' } }
    expect(unavailable(odd)).toEqual([])
    expect(cantRun(odd, 'dmr')).toBe(false)
    expect(cantRun(odd, 'ysf')).toBe(false)
  })
})

describe('a mode section on Modes', () => {
  const off = { dmr: { enabled: false } }
  const on = { dmr: { enabled: true } }

  it('is left out only when the radio cannot run the mode and it is off in the config and the draft', () => {
    expect(leftOut(M17_CAPABILITIES, 'dmr', off, off)).toBe(true)
    expect(leftOut(M17_CAPABILITIES, 'dmr', {}, {})).toBe(true)
    // Still on in the applied config: it stays until the change is applied.
    expect(leftOut(M17_CAPABILITIES, 'dmr', on, off)).toBe(false)
    expect(leftOut(M17_CAPABILITIES, 'dmr', off, on)).toBe(false)
    expect(leftOut(DEMO_CAPABILITIES, 'dmr', off, off)).toBe(false)
    expect(leftOut(undefined, 'dmr', off, off)).toBe(false)
    expect(leftOut(M17_CAPABILITIES, 'm17', {}, {})).toBe(false)
  })

  it('warns only while the mode is on in the draft', () => {
    expect(onButCantRun(M17_CAPABILITIES, 'dmr', on)).toBe(true)
    expect(onButCantRun(M17_CAPABILITIES, 'dmr', off)).toBe(false)
    expect(onButCantRun(DEMO_CAPABILITIES, 'dmr', on)).toBe(false)
    expect(onButCantRun(DEMO_CAPABILITIES, 'm17', { m17: { enabled: true } })).toBe(true)
  })
})
