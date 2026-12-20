// The ICU MessageFormat subset FerroSpot's catalogues use (decision 55,
// docs/i18n.md): `{name}`, `{n, number}`, `{n, plural, =0 {…} one {…} other {…}}`
// with `#`, `{n, selectordinal, …}` and `{x, select, a {…} other {…}}`,
// nested to any depth, and ICU's apostrophe quoting ('' is one apostrophe,
// '{' a literal brace). Small on purpose (decision 22): no date or skeleton
// styles, which go through format.ts instead.

/** `#`: the number of the nearest enclosing plural. */
const HASH = 0
type Arg = { n: string; k?: string; o?: Map<string, Part[]> }
export type Part = string | typeof HASH | Arg
export type Params = Record<string, string | number>

/** Parse a message; throws `SyntaxError` on malformed ICU. */
export function parse(src: string): Part[] {
  let i = 0
  const fail = (): never => {
    throw new SyntaxError(`Bad ICU message at ${i}: ${src}`)
  }
  const space = () => {
    while (/\s/.test(src[i] ?? '')) i++
  }
  const word = () => {
    space()
    const m = /^[^\s,{}]+/.exec(src.slice(i)) ?? fail()
    i += m[0].length
    space()
    return m[0]
  }
  const body = (plural: boolean): Part[] => {
    const out: Part[] = []
    let text = ''
    const flush = () => {
      if (text) out.push(text)
      text = ''
    }
    while (i < src.length && src[i] !== '}') {
      const c = src[i]!
      const next = src[i + 1]
      if (c === '{') {
        flush()
        i++
        out.push(arg(plural))
      } else if (c === '#' && plural) {
        flush()
        out.push(HASH)
        i++
      } else if (c === "'" && next === "'") {
        text += c
        i += 2
      } else if (c === "'" && (next === '{' || next === '}' || (plural && next === '#'))) {
        const end = src.indexOf("'", i + 1)
        const stop = end < 0 ? src.length : end
        text += src.slice(i + 1, stop)
        i = stop + 1
      } else {
        text += c
        i++
      }
    }
    flush()
    return out
  }
  const arg = (plural: boolean): Arg => {
    const a: Arg = { n: word() }
    if (src[i] === ',') {
      i++
      a.k = word()
      const choice = a.k === 'plural' || a.k === 'selectordinal'
      if (choice || a.k === 'select') {
        if (src[i] !== ',') fail()
        i++
        a.o = new Map()
        for (space(); src[i] !== '}'; space()) {
          const key = word()
          if (src[i] !== '{') fail()
          i++
          a.o.set(key, body(choice || plural))
          if (src[i] !== '}') fail()
          i++
        }
        if (!a.o.has('other')) fail()
      } else if (a.k !== 'number') fail()
    }
    if (src[i] !== '}') fail()
    i++
    return a
  }
  const parts = body(false)
  if (i < src.length) fail()
  return parts
}

const cache = new Map<string, unknown>()
/** One `Intl` object per locale and kind, made on first use. */
function intl<T>(key: string, make: () => T): T {
  let v = cache.get(key) as T | undefined
  if (v === undefined) cache.set(key, (v = make()))
  return v
}
const numberFormat = (locale: string) => intl(`n${locale}`, () => new Intl.NumberFormat(locale))
const pluralRules = (locale: string, type: Intl.PluralRuleType) =>
  intl(`p${type}${locale}`, () => new Intl.PluralRules(locale, { type }))
const num = (locale: string, n: number) => numberFormat(locale).format(n)

/** Steps that make `locale`'s number format and plural rules ahead of the
 * first message that needs them, one `Intl` object per step. The first of
 * each costs tens of milliseconds on a slow phone, so the first render with
 * live data would otherwise pay for them in one long task (see warm.ts). */
export const intlSteps = (locale: string): (() => unknown)[] => [
  () => numberFormat(locale),
  () => pluralRules(locale, 'cardinal'),
]

/** Render parsed parts. A plain `{x}` is shown as given (DMR IDs and
 * talkgroups must not get digit grouping); `{x, number}` and `#` are
 * formatted for the locale. */
export function render(parts: readonly Part[], params: Params, locale: string, hash = 0): string {
  let out = ''
  for (const p of parts) {
    if (typeof p === 'string') out += p
    else if (p === HASH) out += num(locale, hash)
    else {
      const v = params[p.n] ?? ''
      if (p.o) {
        const n = Number(v)
        const type = p.k === 'selectordinal' ? 'ordinal' : 'cardinal'
        const key =
          p.k === 'select'
            ? String(v)
            : p.o.has(`=${n}`)
              ? `=${n}`
              : pluralRules(locale, type).select(n)
        out += render(p.o.get(key) ?? p.o.get('other')!, params, locale, p.k === 'select' ? hash : n)
      } else out += p.k === 'number' ? num(locale, Number(v)) : String(v)
    }
  }
  return out
}
