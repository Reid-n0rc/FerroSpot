// The help-text rule (#569, docs/ux.md → Help text): a static line under a
// field is at most 100 characters, an (i) tip at most 240 (English).
import { describe, expect, it } from 'vitest'
import { t } from '../i18n/index.ts'
import { PAGES, type Key, type PageSpec } from './pages.ts'

/** Pages not converted yet: #569's second part (Station, Modes), #570
 * (Radio, Screen, GPS) and #571 (Network logins, MQTT, Host files) empty
 * this list. */
const NOT_CONVERTED: readonly string[] = ['station', 'modes', 'radio', 'networks', 'mqtt', 'hostfiles', 'screen', 'gps']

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
  it('lists only real pages as not converted', () => {
    const pages = PAGES.map((p) => p.page)
    for (const p of NOT_CONVERTED) expect(pages).toContain(p)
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
