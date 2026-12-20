// Catalogue tooling (decision 55, docs/i18n.md): checks web/src/i18n/*.json
// (ARB: flat keys, ICU messages, `@key` translator notes), generates the
// key type src/i18n/keys.gen.ts from en.json, and strips the notes from the
// bundle. Pure functions; the CLI is tools/i18n-keys.ts.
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

/** Problems with a catalogue: malformed ICU, a non-string message, and (for
 * the source, `en.json`) a missing translator note or a note without its
 * message. With `source`, a translation's unknown keys and parameters too. */
export function checkCatalogue(arb: Arb, source?: Arb): string[] {
  const problems: string[] = []
  const sourceParams = source && new Map(Object.entries(messagesOf(source)).map(([k, m]) => [k, paramTypes(parse(m))]))
  for (const [k, v] of Object.entries(arb)) {
    if (k.startsWith('@@')) continue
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
      if (!want) problems.push(`${k}: not in en.json`)
      else for (const p of params.keys()) if (!want.has(p)) problems.push(`${k}: unknown parameter {${p}}`)
    } else {
      const note = arb[`@${k}`] as { description?: unknown } | undefined
      if (typeof note?.description !== 'string' || note.description.trim() === '') {
        problems.push(`${k}: no translator note (@${k}.description)`)
      }
    }
  }
  return problems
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
