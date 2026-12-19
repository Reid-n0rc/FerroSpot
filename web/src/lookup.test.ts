import { describe, expect, it } from 'vitest'
import { baseCallsign, lookupLink } from './lookup.ts'

describe('baseCallsign', () => {
  it('keeps plain callsigns, upper-cased and trimmed', () => {
    for (const c of ['NZ0P', 'W1AW', 'K1A', 'G4KLX', '2E0ABC', 'HB9ABC', '3DA0RU', 'VK2ABCD', 'KC0DEMO'])
      expect(baseCallsign(c)).toBe(c)
    expect(baseCallsign(' nz0p ')).toBe('NZ0P')
  })

  it('drops suffixes and portable markers, keeping the base call', () => {
    expect(baseCallsign('NZ0P-DEREK')).toBe('NZ0P')
    expect(baseCallsign('KC0DEMO-ANN')).toBe('KC0DEMO')
    expect(baseCallsign('NZ0P/P')).toBe('NZ0P')
    expect(baseCallsign('NZ0P/MM')).toBe('NZ0P')
    expect(baseCallsign('NZ0P/QRP')).toBe('NZ0P')
    expect(baseCallsign('W1AW/4')).toBe('W1AW')
    expect(baseCallsign('VE3/NZ0P')).toBe('NZ0P')
    expect(baseCallsign('DL/NZ0P/P')).toBe('NZ0P')
    expect(baseCallsign('F/G4KLX')).toBe('G4KLX')
    // Two callsigns: the longer one is the operator's.
    expect(baseCallsign('VP2V/W1ABC')).toBe('W1ABC')
    expect(baseCallsign('W1ABC/VP2V')).toBe('W1ABC')
  })

  it('refuses IDs, talkgroups, reflectors and placeholders', () => {
    for (const c of [
      '',
      '1234567',
      '3027335',
      'TG 91',
      'TG91',
      '91',
      'N0CALL',
      'nocall',
      'MYCALL',
      'PARROT',
      '@ALL',
      'ALL',
      'FCS00290',
      'YSF12345',
      'US-KCWide',
      'DEMO-REFLECTOR',
      'AMERICA-LINK',
      'VE3',
      'NZ0P1',
      'TOOLONG1ABC',
    ])
      expect(baseCallsign(c), c).toBeUndefined()
  })
})

describe('lookupLink', () => {
  it('points at the chosen site for the base call', () => {
    expect(lookupLink('NZ0P-DEREK', 'qrz')).toEqual({ href: 'https://www.qrz.com/db/NZ0P', site: 'QRZ', call: 'NZ0P' })
    expect(lookupLink('NZ0P/P', 'hamqth')).toEqual({ href: 'https://www.hamqth.com/NZ0P', site: 'HamQTH', call: 'NZ0P' })
    expect(lookupLink('VE3/NZ0P', 'radioid')).toEqual({
      href: 'https://radioid.net/database/view?callsign=NZ0P',
      site: 'RadioID',
      call: 'NZ0P',
    })
  })

  it('gives nothing when lookups are off or it is not a callsign', () => {
    expect(lookupLink('NZ0P', 'off')).toBeUndefined()
    expect(lookupLink('3027335', 'qrz')).toBeUndefined()
    expect(lookupLink('N0CALL', 'qrz')).toBeUndefined()
  })
})
