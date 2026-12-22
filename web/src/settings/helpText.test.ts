// The help-text rule (#569, docs/ux.md → Help text): a static line under a
// field is at most 100 characters, an (i) tip at most 240 (English). Station
// and Modes follow UI criteria 12 and 13 exactly.
import { describe, expect, it } from 'vitest'
import { t } from '../i18n/index.ts'
import { PAGES, pageSpec, type FieldSpec, type Key } from './pages.ts'

/** Pages not converted yet: #570 (Radio, Screen, GPS) and #571 (Network
 * logins, MQTT, Host files) empty this list. */
const NOT_CONVERTED: readonly string[] = ['radio', 'networks', 'mqtt', 'hostfiles', 'screen', 'gps']

const fieldsOf = (page: string): FieldSpec[] =>
  pageSpec(page)!.sections.flatMap((s) => ('list' in s ? s.list.fields : s.fields))

describe('help text', () => {
  it('lists only real pages as not converted, and never Station or Modes', () => {
    const pages = PAGES.map((p) => p.page)
    for (const p of NOT_CONVERTED) expect(pages).toContain(p)
    expect(NOT_CONVERTED).not.toContain('station')
    expect(NOT_CONVERTED).not.toContain('modes')
  })

  it('keeps static lines to 100 characters and tips to 240', () => {
    const long: string[] = []
    for (const page of PAGES) {
      for (const s of page.sections) {
        const tip = 'list' in s ? undefined : s.tip
        if (tip && t(tip).length > 240) long.push(`${page.page} section ${tip}`)
      }
      for (const f of fieldsOf(page.page)) {
        if (f.tip && t(f.tip).length > 240) long.push(`${page.page} ${f.path} tip`)
        if (NOT_CONVERTED.includes(page.page)) continue
        if (f.help && t(f.help).length > 100) long.push(`${page.page} ${f.path} help`)
      }
    }
    expect(long).toEqual([])
  })
})

/** What a field shows: its static line and its (i) text, `null` for none. */
const shown = (page: string, path: string) => {
  const f = fieldsOf(page).find((x) => x.path === path)!
  const words = (k: Key | undefined) => (k ? t(k) : null)
  return { label: t(f.label), help: words(f.help), tip: words(f.tip) }
}

describe('Station (UI criterion 12)', () => {
  it('has exactly the lines and tips of the criteria', () => {
    expect(shown('station', 'station.callsign')).toEqual({ label: 'Callsign', help: null, tip: null })
    expect(shown('station', 'station.dmr_id').tip).toBeNull()
    expect(shown('station', 'station.description')).toEqual({
      label: 'Description',
      help: null,
      tip: 'Networks show this with your station. At most 64 characters.',
    })
    expect(shown('station', 'station.url')).toEqual({
      label: 'Web page',
      help: null,
      tip: 'Networks show this link with your station, for example your QRZ.com page.',
    })
    expect(shown('station', 'station.location')).toEqual({
      label: 'Location',
      help: null,
      tip: 'The town or grid square networks show, for example Springfield, IL.',
    })
    expect(shown('station', 'station.latitude')).toEqual({ label: 'Latitude', help: 'North is positive, e.g. 39.78.', tip: null })
    expect(shown('station', 'station.longitude')).toEqual({ label: 'Longitude', help: 'East is positive, e.g. -89.65.', tip: null })
    expect(shown('station', 'station.height_m')).toEqual({ label: 'Antenna height above ground', help: null, tip: null })
    expect(shown('station', 'station.cw_id.callsign')).toEqual({
      label: 'Callsign to send',
      help: 'Empty sends the station callsign.',
      tip: 'Add a suffix if you need one, for example N0CALL/P.',
    })
    expect(shown('station', 'web.lookup')).toEqual({
      label: 'Default lookup site',
      help: null,
      tip: "For visitors who aren't signed in, and for every browser that hasn't picked its own in Display settings. A browser's own choice wins.",
    })
    const [, position] = pageSpec('station')!.sections
    expect('intro' in position! && t(position.intro!)).toBe('Networks and maps show these publicly. Round them to hide your exact address.')
  })
})

describe('Modes (UI criterion 13)', () => {
  it('has exactly the lines and tips of the criteria', () => {
    expect(shown('modes', 'dmr.color_code')).toEqual({ label: 'Colour code', help: "Must match your radio's channel.", tip: null })
    expect(shown('modes', 'dmr.beacons.mode')).toEqual({
      label: 'Roaming beacons',
      help: null,
      tip: 'Short idle transmissions that let roaming radios find the hotspot.',
    })
    expect(shown('modes', 'ysf.suffix')).toEqual({ label: 'Callsign suffix', help: 'RPT or ND, as your reflector expects.', tip: null })
    expect(shown('modes', 'ysf.inactivity_timeout_min')).toEqual({
      label: 'Unlink after',
      help: '0 never unlinks.',
      tip: 'Minutes without traffic before the reflector is unlinked.',
    })
    expect(shown('modes', 'ysf.options')).toEqual({
      label: 'DG-ID bookings',
      help: null,
      tip: 'Sent to the reflector, for example 20;21;. Leave empty if your reflector needs none.',
    })
  })
})
