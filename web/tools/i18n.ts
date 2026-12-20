// Catalogue tooling (decision 55, docs/i18n.md): checks web/src/i18n/*.json
// (ARB: flat keys, ICU messages, `@key` translator notes), generates the
// key type src/i18n/keys.gen.ts from en.json, and strips the notes from the
// bundle. Pure functions; the CLI is tools/i18n-keys.ts.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse, type Part } from '../src/i18n/icu.ts'

export type Arb = Record<string, unknown>

/** The parameters a message uses: `number` for plural, selectordinal and
 * number arguments, `string | number` for select and plain ones. */
export function paramTypes(parts: readonly Part[], into = new Map<string, string>()): Map<string, string> {
  for (const p of parts) {
    if (typeof p !== 'object') continue
    // A parameter used both ways must be a number.
    if (into.get(p.n) !== 'number') into.set(p.n, p.k && p.k !== 'select' ? 'number' : 'string | number')
    for (const sub of p.o?.values() ?? []) paramTypes(sub, into)
  }
  return into
}

/** The messages of an ARB file: every key that isn't `@…` metadata. */
export function messagesOf(arb: Arb): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(arb)) if (!k.startsWith('@')) out[k] = String(v)
  return out
}

/** A translation's own language from its file name or `@@locale`
 * (`de`, `pt-BR`; Weblate may write `pt_BR`), for comparing the two. */
const normalTag = (tag: string) => tag.replace(/_/g, '-').toLowerCase()

/** Problems with a catalogue: malformed ICU, a non-string message, and (for
 * the source, `en.json`) a missing translator note or a note without its
 * message. With `source`, a translation's unknown keys, unknown or missing
 * parameters, and a parameter used as a number where English doesn't; with
 * `locale` (from the file name), an `@@locale` naming another language. A
 * translation may leave keys out, hold empty messages (both fall back to
 * English) and carry its own `@key` notes or `@@` metadata. */
export function checkCatalogue(arb: Arb, source?: Arb, locale?: string): string[] {
  const problems: string[] = []
  const sourceParams = source && new Map(Object.entries(messagesOf(source)).map(([k, m]) => [k, paramTypes(parse(m))]))
  for (const [k, v] of Object.entries(arb)) {
    if (k.startsWith('@@')) {
      if (k === '@@locale' && locale !== undefined && (typeof v !== 'string' || normalTag(v) !== normalTag(locale))) {
        problems.push(`@@locale: ${JSON.stringify(v)}, but the file is ${locale}`)
      }
      continue
    }
    if (k.startsWith('@')) {
      if (!source && !(k.slice(1) in arb)) problems.push(`${k}: note without a message`)
      continue
    }
    if (typeof v !== 'string') {
      problems.push(`${k}: not a string`)
      continue
    }
    let params: Map<string, string>
    try {
      params = paramTypes(parse(v))
    } catch (e) {
      problems.push(`${k}: ${(e as Error).message}`)
      continue
    }
    if (sourceParams) {
      const want = sourceParams.get(k)
      if (!want) {
        problems.push(`${k}: not in en.json`)
        continue
      }
      // Untranslated: falls back to English.
      if (v.trim() === '') continue
      for (const [p, type] of params) {
        if (!want.has(p)) problems.push(`${k}: unknown parameter {${p}}`)
        else if (type === 'number' && want.get(p) !== 'number') problems.push(`${k}: {${p}} is not a number in en.json`)
      }
      for (const p of want.keys()) if (!params.has(p)) problems.push(`${k}: missing parameter {${p}}`)
    } else {
      const note = arb[`@${k}`] as { description?: unknown } | undefined
      if (typeof note?.description !== 'string' || note.description.trim() === '') {
        problems.push(`${k}: no translator note (@${k}.description)`)
      }
    }
  }
  return problems
}

/** Every catalogue file's problems, `<file> <problem>`: `en.json` as the
 * source, each other `<lang>.json` as a translation of it. `files` maps file
 * names to their text, so CI checks the real files and tests check fixtures
 * the same way. */
export function checkCatalogueFiles(files: Readonly<Record<string, string>>): string[] {
  const problems: string[] = []
  const read = (name: string): Arb | undefined => {
    try {
      const arb = JSON.parse(files[name]!) as unknown
      if (typeof arb === 'object' && arb !== null && !Array.isArray(arb)) return arb as Arb
    } catch {
      // Reported below.
    }
    problems.push(`${name} is not a JSON object`)
    return undefined
  }
  if (!('en.json' in files)) return ['en.json is missing']
  const source = read('en.json')
  if (!source) return problems
  problems.push(...checkCatalogue(source).map((p) => `en.json ${p}`))
  for (const name of Object.keys(files).filter((f) => f !== 'en.json').sort()) {
    const lang = name.replace(/\.json$/, '')
    if (!/^[a-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/.test(lang)) {
      problems.push(`${name}: not a language tag (web/src/i18n/<lang>.json)`)
      continue
    }
    const arb = read(name)
    if (arb) problems.push(...checkCatalogue(arb, source, lang).map((p) => `${name} ${p}`))
  }
  return problems
}

/** How much of the source a catalogue translates, in whole percent rounded
 * down (79.9 % is 79, so it isn't picked automatically): its non-empty
 * messages for keys English has, over English's messages. */
export function coverageOf(arb: Arb, source: Arb): number {
  const want = Object.keys(messagesOf(source))
  if (want.length === 0) return 0
  const done = want.filter((k) => typeof arb[k] === 'string' && (arb[k] as string).trim() !== '').length
  return Math.floor((100 * done) / want.length)
}

/** A language in its own name (`Deutsch`, `Français`, `日本語`), from
 * `Intl.DisplayNames`; the tag itself where the runtime has no name. */
export function languageName(tag: string): string {
  let name: string | undefined
  try {
    name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag)
  } catch {
    name = undefined
  }
  if (!name) return tag
  return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1)
}

/** The messages a translation ships: no notes, no metadata, no empty
 * messages (those fall back to English anyway), no keys English lacks. */
export function shippedMessages(arb: Arb, source: Arb): Record<string, string> {
  const want = messagesOf(source)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(arb)) {
    if (k in want && typeof v === 'string' && v.trim() !== '') out[k] = v
  }
  return out
}

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

/** The TypeScript for src/i18n/keys.gen.ts: one entry per key with its
 * parameters, so `t()` checks keys and arguments at compile time. */
export function generateKeys(arb: Arb): string {
  const lines = Object.entries(messagesOf(arb))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, m]) => {
      const params = [...paramTypes(parse(m))].map(([p, type]) => `${/^[A-Za-z_$][\w$]*$/.test(p) ? p : quote(p)}: ${type}`)
      return `  ${quote(k)}: ${params.length ? `{ ${params.join('; ')} }` : 'Record<never, never>'}`
    })
  return [
    '// Generated from en.json by `npm run i18n` (tools/i18n-keys.ts). Do not edit.',
    'export interface Messages {',
    ...lines,
    '}',
    '',
  ].join('\n')
}

/** Vite plugin: catalogues ship without their translator notes. */
export function stripNotes() {
  return {
    name: 'ferrospot-i18n-strip-notes',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      const [path = '', query = ''] = id.split('?')
      // `?raw` and `?url` imports are not the catalogue itself (tests read the notes).
      if (!/\/src\/i18n\/[^/]+\.json$/.test(path) || /(^|&)(raw|url)\b/.test(query)) return undefined
      return { code: JSON.stringify(messagesOf(JSON.parse(code) as Arb)), map: null }
    },
  }
}

/** The virtual module the app imports the language list from. */
export const LANGUAGES_ID = 'virtual:ferrospot/languages'
const CATALOGUE_ID = 'virtual:ferrospot/catalogue/'
/** Resolved ids start with `\0`, so no other plugin touches them. */
const RESOLVED = '\0'

export interface LanguageInfo {
  /** The catalogue's language tag, its file name: `de`, `pt-BR`. */
  code: string
  /** In its own language: `Deutsch`. */
  name: string
  /** Whole percent of English's messages it translates (English: 100). */
  coverage: number
}

/** The language list from the catalogue files (`<lang>.json` → text):
 * English first, then the rest by code. */
export function languagesOf(files: Readonly<Record<string, string>>): LanguageInfo[] {
  const source = JSON.parse(files['en.json']!) as Arb
  const out: LanguageInfo[] = [{ code: 'en', name: languageName('en'), coverage: 100 }]
  for (const name of Object.keys(files).sort()) {
    if (name === 'en.json') continue
    const code = name.replace(/\.json$/, '')
    out.push({ code, name: languageName(code), coverage: coverageOf(JSON.parse(files[name]!) as Arb, source) })
  }
  return out
}

/** The code of `virtual:ferrospot/languages`: `LANGUAGES` and a loader per
 * translation, each its own chunk (`assets/i18n-<lang>-<hash>.js`). */
export function languagesModule(languages: readonly LanguageInfo[]): string {
  const loaders = languages
    .filter((l) => l.code !== 'en')
    .map((l) => `  ${JSON.stringify(l.code)}: () => import(${JSON.stringify(CATALOGUE_ID + l.code)}),`)
  return [
    `export const LANGUAGES = ${JSON.stringify(languages)}`,
    'export const LOADERS = {',
    ...loaders,
    '}',
    '',
  ].join('\n')
}

/** Vite plugin for the translations (docs/i18n.md): `virtual:ferrospot/
 * languages` lists every `src/i18n/<lang>.json` with its own name and
 * coverage, computed at build time, and loads each translation on demand as
 * its own hashed chunk (`assets/i18n-<lang>-<hash>.js`, never in the main
 * bundle), without notes or empty messages. */
export function catalogues(options: { dir?: string } = {}) {
  let dir = options.dir ?? ''
  const files = (): Record<string, string> => {
    const out: Record<string, string> = {}
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) out[f] = readFileSync(join(dir, f), 'utf8')
    return out
  }
  return {
    name: 'ferrospot-i18n-catalogues',
    configResolved(config: { root: string }) {
      if (!options.dir) dir = resolve(config.root, 'src/i18n')
    },
    resolveId(id: string) {
      return id === LANGUAGES_ID || id.startsWith(CATALOGUE_ID) ? RESOLVED + id : undefined
    },
    load(this: { addWatchFile(f: string): void }, id: string) {
      if (id === RESOLVED + LANGUAGES_ID) {
        const all = files()
        for (const f of Object.keys(all)) this.addWatchFile(join(dir, f))
        return languagesModule(languagesOf(all))
      }
      if (id.startsWith(RESOLVED + CATALOGUE_ID)) {
        const code = id.slice(RESOLVED.length + CATALOGUE_ID.length)
        const all = files()
        this.addWatchFile(join(dir, `${code}.json`))
        const messages = shippedMessages(JSON.parse(all[`${code}.json`]!) as Arb, JSON.parse(all['en.json']!) as Arb)
        return `export default JSON.parse(${JSON.stringify(JSON.stringify(messages))})\n`
      }
      return undefined
    },
    outputOptions(opts: { chunkFileNames?: unknown }) {
      const prev = opts.chunkFileNames ?? 'assets/[name]-[hash].js'
      return {
        ...opts,
        chunkFileNames: (chunk: { facadeModuleId?: string | null }) => {
          const id = chunk.facadeModuleId ?? ''
          if (id.startsWith(RESOLVED + CATALOGUE_ID)) return `assets/i18n-${id.slice(RESOLVED.length + CATALOGUE_ID.length)}-[hash].js`
          return typeof prev === 'function' ? (prev as (c: unknown) => string)(chunk) : (prev as string)
        },
      }
    },
  }
}
