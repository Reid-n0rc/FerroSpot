import { describe, expect, it } from 'vitest'
import type { Call } from './feed.ts'
import {
  age,
  callBer,
  callDuration,
  callLoss,
  callMode,
  callNote,
  callRssi,
  seconds,
} from './format.ts'

const T0 = Date.parse('2026-12-16T16:40:00.000Z')
const call = (over: Partial<Call>): Call => ({
  mode: 'DMR',
  source: 'rf',
  from: 'N0CALL',
  to: 'TG 91',
  started: '2026-12-16T16:40:00.000Z',
  state: 'end',
  ...over,
})

describe('format', () => {
  it('ages', () => {
    expect(age('2026-12-16T16:40:00.000Z', T0 + 500)).toBe('just now')
    expect(age('2026-12-16T16:40:00.000Z', T0 + 12_000)).toBe('12 s ago')
    expect(age('2026-12-16T16:40:00.000Z', T0 + 185_000)).toBe('3 min ago')
    expect(age('2026-12-16T16:40:00.000Z', T0 + 7_300_000)).toBe('2 h ago')
    expect(age('2026-12-16T16:40:00.000Z', T0 + 4 * 86_400_000)).toBe('4 d ago')
    expect(age('garbage', T0)).toBe('unknown')
  })

  it('durations, including a running call', () => {
    expect(seconds(4.24)).toBe('4.2 s')
    expect(seconds(65)).toBe('1:05')
    expect(callDuration(call({ duration_s: 5.1 }), T0)).toBe('5.1 s')
    expect(callDuration(call({ state: 'start' }), T0 + 3_000)).toBe('3.0 s')
    expect(callDuration(call({}), T0)).toBe('—')
  })

  it('call columns', () => {
    expect(callMode(call({ slot: 2 }))).toBe('DMR TS2')
    expect(callMode(call({ mode: 'YSF' }))).toBe('YSF')
    expect(callRssi(call({ rssi_dbm: -55 }))).toBe('\u221255 dBm')
    expect(callRssi(call({}))).toBe('—')
    expect(callLoss(call({ loss_pct: 1.25 }))).toBe('1.3 %')
    expect(callLoss(call({}))).toBe('—')
    expect(callBer(call({ ber_pct: 0.4 }))).toBe('0.4 %')
    expect(callNote(call({ state: 'lost' }))).toBe('Lost')
    expect(callNote(call({ state: 'end' }))).toBeUndefined()
  })
})
