import { describe, expect, it } from 'vitest'
import { checkCatalogue, generateKeys, messagesOf, paramTypes, stripNotes, type Arb } from '../../tools/i18n.ts'
import { parse } from './icu.ts'
import en from './en.json'
import generated from './keys.gen.ts?raw'

// The unstripped catalogue, as translators and Weblate see it.
const sourceFiles = import.meta.glob<string>('./*.json', { query: '?raw', import: 'default', eager: true })
const source = JSON.parse(sourceFiles['./en.json']!) as Arb

describe('en.json', () => {
  it('is valid: ICU parses, every message has a translator note', () => {
    expect(checkCatalogue(source)).toEqual([])
    expect(source['@@locale']).toBe('en')
  })

  it('has keys.gen.ts up to date (npm run i18n)', () => {
    expect(generated).toBe(generateKeys(source))
  })

  it('ships without the translator notes', () => {
    expect(Object.keys(en).some((k) => k.startsWith('@'))).toBe(false)
    expect(Object.keys(en)).toEqual(Object.keys(messagesOf(source)))
  })
})

describe('catalogue checks', () => {
  it('reports malformed ICU, non-strings, and missing or orphan notes', () => {
    expect(
      checkCatalogue({
        ok: 'Fine',
        '@ok': { description: 'A note' },
        bad: '{n, plural, one {x}}',
        '@bad': { description: 'x' },
        num: 3,
        bare: 'No note',
        blank: 'Blank note',
        '@blank': { description: ' ' },
        '@orphan': { description: 'No message' },
      }),
    ).toEqual([
      expect.stringMatching(/^bad: Bad ICU message/),
      'num: not a string',
      'bare: no translator note (@bare.description)',
      'blank: no translator note (@blank.description)',
      '@orphan: note without a message',
    ])
  })

  it('checks a translation against the source: unknown keys and parameters', () => {
    const base = { a: 'Hello {name}', '@a': { description: 'x' } }
    expect(checkCatalogue({ '@@locale': 'pl', a: 'Cześć {name}', '@a': {} }, base)).toEqual([])
    expect(checkCatalogue({ a: 'Cześć {nam}', b: 'Extra' }, base)).toEqual(['a: unknown parameter {nam}', 'b: not in en.json'])
  })

  it('types parameters: numbers for plurals and number, anything for plain and select', () => {
    const types = paramTypes(parse('{a} {b, number} {c, select, x {{a, plural, other {#}}} other {}} {d, selectordinal, other {#}}'))
    expect(Object.fromEntries(types)).toEqual({ a: 'number', b: 'number', c: 'string | number', d: 'number' })
  })

  it('generates sorted keys, quoting names that are not identifiers', () => {
    expect(generateKeys({ 'b.x': '{count, plural, other {#}}', 'a.y': 'Hi', 'c.z': '{odd-name}' })).toBe(
      [
        '// Generated from en.json by `npm run i18n` (tools/i18n-keys.ts). Do not edit.',
        'export interface Messages {',
        "  'a.y': Record<never, never>",
        "  'b.x': { count: number }",
        "  'c.z': { 'odd-name': string | number }",
        '}',
        '',
      ].join('\n'),
    )
  })

  it('strips notes from catalogue JSON only', () => {
    const plugin = stripNotes()
    const code = JSON.stringify({ '@@locale': 'en', a: 'A', '@a': { description: 'x' } })
    expect(plugin.transform(code, '/w/web/src/i18n/en.json?import')).toEqual({ code: '{"a":"A"}', map: null })
    expect(plugin.transform(code, '/w/web/src/fixtures/station-snapshot.json')).toBeUndefined()
    expect(plugin.transform(code, '/w/web/src/i18n/en.json?raw')).toBeUndefined()
  })
})
