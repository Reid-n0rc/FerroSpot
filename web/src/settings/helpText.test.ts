// The help-text rule (#569, docs/ux.md → Help text): a static line under a
// field is at most 100 characters, an (i) tip at most 240 (English).
import { describe, expect, it } from 'vitest'
import { t } from '../i18n/index.ts'
import { PAGES, pageSpec, type FieldSpec } from './pages.ts'

/** Pages not converted yet: #569's second part (Station, Modes), #570
 * (Radio, Screen, GPS) and #571 (Network logins, MQTT, Host files) empty
 * this list. */
const NOT_CONVERTED: readonly string[] = ['station', 'modes', 'radio', 'networks', 'mqtt', 'hostfiles', 'screen', 'gps']

const fieldsOf = (page: string): FieldSpec[] =>
  pageSpec(page)!.sections.flatMap((s) => ('list' in s ? s.list.fields : s.fields))

describe('help text', () => {
  it('lists only real pages as not converted', () => {
    const pages = PAGES.map((p) => p.page)
    for (const p of NOT_CONVERTED) expect(pages).toContain(p)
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
