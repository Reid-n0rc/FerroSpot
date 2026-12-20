import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  catalogues,
  checkCatalogue,
  checkCatalogueFiles,
  coverageOf,
  generateKeys,
  languageName,
  languagesModule,
  languagesOf,
  LANGUAGES_ID,
  messagesOf,
  paramTypes,
  shippedMessages,
  stripNotes,
  type Arb,
} from '../../tools/i18n.ts'
import { parse } from './icu.ts'
import en from './en.json'
import generated from './keys.gen.ts?raw'

// The unstripped catalogue, as translators and Weblate see it.
const sourceFiles = import.meta.glob<string>('./*.json', { query: '?raw', import: 'default', eager: true })
const source = JSON.parse(sourceFiles['./en.json']!) as Arb

// Fixture catalogues (tools/fixtures/i18n/<set>/): good ones in the shapes
// Weblate writes, bad ones with each kind of mistake.
const fixtureFiles = import.meta.glob<string>('../../tools/fixtures/i18n/*/*.json', { query: '?raw', import: 'default', eager: true })
const fixtures = (set: string): Record<string, string> =>
  Object.fromEntries(
    Object.entries(fixtureFiles)
      .filter(([path]) => path.includes(`/${set}/`))
      .map(([path, text]) => [path.slice(path.lastIndexOf('/') + 1), text]),
  )

describe('every catalogue (CI)', () => {
  it('passes: translations have only keys and parameters en.json has, valid ICU and their own @@locale', () => {
    const files = Object.fromEntries(Object.entries(sourceFiles).map(([path, text]) => [path.slice(2), text]))
    expect(checkCatalogueFiles(files)).toEqual([])
  })

  it("accepts Weblate's shapes: no @@locale, empty notes and messages, metadata, missing keys", () => {
    expect(checkCatalogueFiles(fixtures('good'))).toEqual([])
  })

  it('fails on unknown keys, wrong or missing parameters, malformed ICU and a wrong @@locale', () => {
    expect(checkCatalogueFiles(fixtures('bad'))).toEqual([
      'Not a file.json: not a language tag (web/src/i18n/<lang>.json)',
      'de.json greet: unknown parameter {nam}',
      'de.json greet: missing parameter {name}',
      'de.json extra: not in en.json',
      expect.stringMatching(/^de\.json calls: Bad ICU message/),
      'fr.json @@locale: "de", but the file is fr',
      'fr.json linked: missing parameter {reflector}',
      'fr.json title: unknown parameter {title}',
      'fr.json greet: not a string',
      'ja.json is not a JSON object',
    ])
    expect(checkCatalogueFiles({ 'de.json': '{}' })).toEqual(['en.json is missing'])
    expect(checkCatalogueFiles({ 'en.json': 'nope' })).toEqual(['en.json is not a JSON object'])
  })

  it('fails on a parameter used as a number where English does not', () => {
    const base = { a: 'Linked to {name}', '@a': { description: 'x' } }
    expect(checkCatalogue({ a: '{name, plural, other {#}}' }, base)).toEqual(['a: {name} is not a number in en.json'])
  })
})

describe('coverage and the language list', () => {
  const good = fixtures('good')
  const en = JSON.parse(good['en.json']!) as Arb

  it('counts non-empty messages for keys English has, rounded down', () => {
    expect(coverageOf({}, en)).toBe(0)
    expect(coverageOf(JSON.parse(good['nl.json']!) as Arb, en)).toBe(25)
    expect(coverageOf({ greet: 'a', calls: 'b', linked: 'c', extra: 'd' }, en)).toBe(75)
    expect(coverageOf({ a: 'x' }, {})).toBe(0)
  })

  it('names each language in its own language', () => {
    expect(['de', 'fr', 'ja', 'pl', 'en'].map(languageName)).toEqual(['Deutsch', 'Français', '日本語', 'Polski', 'English'])
    expect(languageName('not a tag')).toBe('not a tag')
  })

  it('ships a translation without notes, metadata, empty messages or unknown keys', () => {
    expect(shippedMessages({ '@@locale': 'nl', greet: 'Hallo {name}', '@greet': {}, calls: '', title: ' ', x: 'y' }, en)).toEqual({
      greet: 'Hallo {name}',
    })
  })

  it('lists English first, then every translation with its coverage, and a loader per translation', () => {
    const list = languagesOf(good)
    expect(list).toEqual([
      { code: 'en', name: 'English', coverage: 100 },
      { code: 'de', name: 'Deutsch', coverage: 0 },
      { code: 'nl', name: 'Nederlands', coverage: 25 },
      { code: 'pl', name: 'Polski', coverage: 50 },
      { code: 'pt_BR', name: expect.any(String), coverage: 25 },
    ])
    const code = languagesModule(list.slice(0, 2))
    expect(code).toContain('export const LANGUAGES = [{"code":"en"')
    expect(code).toContain('"de": () => import("virtual:ferrospot/catalogue/de"),')
    expect(code).not.toContain('catalogue/en')
  })

  it('is a Vite plugin: the list, each catalogue as its own chunk named i18n-<lang>', () => {
    const dir = join(process.cwd(), 'tools/fixtures/i18n/good')
    const plugin = catalogues({ dir })
    plugin.configResolved({ root: '/elsewhere' })
    const watched: string[] = []
    const ctx = { addWatchFile: (f: string) => void watched.push(f) }
    expect(plugin.resolveId(LANGUAGES_ID)).toBe(`\0${LANGUAGES_ID}`)
    expect(plugin.resolveId('virtual:ferrospot/catalogue/de')).toBe('\0virtual:ferrospot/catalogue/de')
    expect(plugin.resolveId('./other.ts')).toBeUndefined()
    expect(plugin.load.call(ctx, `\0${LANGUAGES_ID}`)).toContain('"code":"nl","name":"Nederlands","coverage":25')
    expect(plugin.load.call(ctx, '\0virtual:ferrospot/catalogue/nl')).toBe(
      'export default JSON.parse("{\\"greet\\":\\"Hallo {name}\\"}")\n',
    )
    expect(plugin.load.call(ctx, '/src/main.tsx')).toBeUndefined()
    expect(watched.some((f) => f.endsWith('/nl.json'))).toBe(true)

    const names = plugin.outputOptions({}).chunkFileNames
    expect(names({ facadeModuleId: '\0virtual:ferrospot/catalogue/de' })).toBe('assets/i18n-de-[hash].js')
    expect(names({ facadeModuleId: '/w/src/pages/About.tsx' })).toBe('assets/[name]-[hash].js')
    expect(names({ facadeModuleId: null })).toBe('assets/[name]-[hash].js')
    const custom = plugin.outputOptions({ chunkFileNames: () => 'x/[name].js' }).chunkFileNames
    expect(custom({ facadeModuleId: '/a.ts' })).toBe('x/[name].js')
    // Without a directory of its own, the app's src/i18n.
    const app = catalogues()
    app.configResolved({ root: process.cwd() })
    expect(app.load.call(ctx, `\0${LANGUAGES_ID}`)).toContain('"code":"en","name":"English","coverage":100')
  })
})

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
    expect(checkCatalogue({ a: 'Cześć {nam}', b: 'Extra' }, base)).toEqual([
      'a: unknown parameter {nam}',
      'a: missing parameter {name}',
      'b: not in en.json',
    ])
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
