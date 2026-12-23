// The help-text rule (#569, docs/ux.md → Help text): a static line under a
// field is at most 100 characters, an (i) tip at most 240 (English). Station
// and Modes follow UI criteria 12 and 13 exactly.
import { describe, expect, it } from 'vitest'
import { t } from '../i18n/index.ts'
import { PAGES, pageSpec, type FieldSpec, type Key, type PageSpec } from './pages.ts'

/** Pages not converted yet: #570 (Radio, Screen, GPS) and #571 (Network
 * logins, MQTT, Host files) empty this list. */
const NOT_CONVERTED: readonly string[] = ['radio', 'networks', 'mqtt', 'hostfiles', 'screen', 'gps']

/** Every help line over 100 and tip over 240 characters; the help lines of
 * pages in `skip` are not checked yet, their tips are. */
function tooLong(pages: readonly PageSpec[], skip: readonly string[], say: (k: Key) => string = t): string[] {
  const long: string[] = []
  for (const page of pages) {
    for (const s of page.sections) {
      const tip = 'list' in s ? undefined : s.tip
      if (tip && say(tip).length > 240) long.push(`${page.page} section ${tip}`)
      for (const f of 'list' in s ? s.list.fields : s.fields) {
        if (f.tip && say(f.tip).length > 240) long.push(`${page.page} ${f.path} tip`)
        if (!skip.includes(page.page) && f.help && say(f.help).length > 100) long.push(`${page.page} ${f.path} help`)
      }
    }
  }
  return long
}

describe('help text', () => {
  it('lists only real pages as not converted, and never Station or Modes', () => {
    const pages = PAGES.map((p) => p.page)
    for (const p of NOT_CONVERTED) expect(pages).toContain(p)
    expect(NOT_CONVERTED).not.toContain('station')
    expect(NOT_CONVERTED).not.toContain('modes')
  })

  it('keeps static lines to 100 characters and tips to 240', () => {
    expect(tooLong(PAGES, NOT_CONVERTED)).toEqual([])
  })

  it('reports a help line over 100 and a tip over 240, and skips only the help of a listed page', () => {
    // A made-up key says as many characters as its number.
    const k = (n: number) => String(n) as Key
    const say = (key: Key) => 'x'.repeat(Number(key))
    const page = (name: string, help: number, tip: number): PageSpec => ({
      page: name,
      sections: [
        { tip: k(tip), fields: [{ path: 'a', label: k(1), help: k(help), tip: k(tip) }] },
        { list: { path: 'l', title: k(1), fields: [{ path: 'b', label: k(1), help: k(help) }] } } as PageSpec['sections'][number],
      ],
    })
    expect(tooLong([page('ok', 100, 240)], [], say)).toEqual([])
    expect(tooLong([page('over', 101, 241)], [], say)).toEqual(['over section 241', 'over a tip', 'over a help', 'over b help'])
    expect(tooLong([page('skipped', 101, 241)], ['skipped'], say)).toEqual(['skipped section 241', 'skipped a tip'])
  })
})

const fieldsOf = (page: string): FieldSpec[] =>
  pageSpec(page)!.sections.flatMap((s) => ('list' in s ? s.list.fields : s.fields))

/** What a field shows: its static line and its (i) text, `null` for none. */
const shown = (page: string, path: string) => {
  const f = fieldsOf(page).find((x) => x.path === path)!
  const words = (k: Key | undefined) => (k ? t(k) : null)
  return { label: t(f.label), help: words(f.help), tip: words(f.tip) }
}

describe('Station (UI criterion 12)', () => {
  it('has exactly the lines and tips of the criteria', () => {
    expect(shown('station', 'station.callsign')).toEqual({ label: 'Callsign', help: null, tip: null })
    // #622 (fs-ux's line 2): the help line went behind the (i).
    expect(shown('station', 'station.dmr_id')).toEqual({
      label: 'DMR ID',
      help: null,
      tip: "Your 7-digit ID from RadioID.net (6 digits for a repeater). Each network in Network logins adds this hotspot's suffix to it.",
    })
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
