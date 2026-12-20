// The config document in the browser (#40): `GET /api/v1/config` sends TOML,
// and validate, preview and apply take TOML. This reads and writes the part
// of TOML a config uses (tables, arrays of tables, strings, integers,
// floats, booleans, arrays and inline tables), with no library: about 1 KB
// instead of a parser several times that (decision 22's bundle budget).
// Dates, multi-line strings and special floats are refused: no setting uses
// them. Pure, unit-tested against the server's own output
// (fixtures/config-redacted.toml).

export type Value = string | number | boolean | Value[] | Doc
export interface Doc {
  [key: string]: Value | undefined
}

export const isTable = (v: unknown): v is Doc =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** A TOML text the reader can't take: where, so a raw editor can point at it. */
export class TomlError extends Error {
  readonly line: number
  constructor(message: string, line: number) {
    super(message)
    this.line = line
  }
}

const BARE = /^[A-Za-z0-9_-]+$/
const ESCAPES: Readonly<Record<string, string>> = {
  b: '\b',
  t: '\t',
  n: '\n',
  f: '\f',
  r: '\r',
  '"': '"',
  '\\': '\\',
}

/** The tables and values of `text`. */
export function parseToml(text: string): Doc {
  let i = 0
  const root: Doc = {}
  let table = root
  const line = () => text.slice(0, i).split('\n').length
  const fail = (what: string): never => {
    throw new TomlError(what, line())
  }
  const blank = () => {
    for (;;) {
      const c = text[i]
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') i++
      else if (c === '#') while (i < text.length && text[i] !== '\n') i++
      else return
    }
  }
  const spaces = () => {
    while (text[i] === ' ' || text[i] === '\t') i++
  }
  const endOfLine = () => {
    spaces()
    if (text[i] === '#') while (i < text.length && text[i] !== '\n') i++
    if (text[i] === '\r') i++
    if (i < text.length && text[i] !== '\n') fail('expected the end of the line')
  }
  const string = (): string => {
    const quote = text[i++]
    let out = ''
    for (;;) {
      const c = text[i++]
      if (c === undefined || c === '\n') return fail('unterminated string')
      if (c === quote) return out
      if (c === '\\' && quote === '"') {
        const e = text[i++] ?? ''
        if (e === 'u' || e === 'U') {
          const n = e === 'u' ? 4 : 8
          const hex = text.slice(i, i + n)
          if (!/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== n) fail('bad escape')
          out += String.fromCodePoint(parseInt(hex, 16))
          i += n
        } else {
          out += ESCAPES[e] ?? fail('bad escape')
        }
      } else out += c
    }
  }
  const key = (): string[] => {
    const parts: string[] = []
    for (;;) {
      spaces()
      if (text[i] === '"' || text[i] === "'") parts.push(string())
      else {
        const start = i
        while (i < text.length && /[A-Za-z0-9_-]/.test(text[i] ?? '')) i++
        if (i === start) fail('expected a key')
        parts.push(text.slice(start, i))
      }
      spaces()
      if (text[i] !== '.') return parts
      i++
    }
  }
  const value = (): Value => {
    const c = text[i]
    if (c === '"' || c === "'") {
      if (text.startsWith(c.repeat(3), i)) fail('multi-line strings are not supported')
      return string()
    }
    if (c === '[') {
      i++
      const items: Value[] = []
      for (;;) {
        blank()
        if (text[i] === ']') {
          i++
          return items
        }
        items.push(value())
        blank()
        if (text[i] === ',') i++
        else if (text[i] !== ']') fail('expected , or ] in an array')
      }
    }
    if (c === '{') {
      i++
      const t: Doc = {}
      spaces()
      if (text[i] === '}') {
        i++
        return t
      }
      for (;;) {
        assign(t, key())
        spaces()
        if (text[i] === '}') {
          i++
          return t
        }
        if (text[i++] !== ',') fail('expected , or } in an inline table')
      }
    }
    const m = /^(true|false|[+-]?[0-9][0-9_]*(\.[0-9_]+)?([eE][+-]?[0-9_]+)?)(?=[\s,\]}#]|$)/.exec(text.slice(i))
    if (!m) return fail('expected a value')
    i += m[0].length
    if (m[1] === 'true' || m[1] === 'false') return m[1] === 'true'
    return Number(m[1]!.replaceAll('_', ''))
  }
  const assign = (t: Doc, path: string[]) => {
    if (text[i++] !== '=') fail('expected =')
    spaces()
    const v = value()
    const last = path[path.length - 1]!
    const owner = descend(t, path.slice(0, -1))
    if (owner[last] !== undefined) fail(`duplicate key ${last}`)
    owner[last] = v
  }
  const descend = (t: Doc, path: string[]): Doc => {
    let cur = t
    for (const p of path) {
      let next = cur[p]
      if (Array.isArray(next)) next = next[next.length - 1]
      if (next === undefined) cur[p] = next = {}
      if (!isTable(next)) return fail(`${p} is not a table`)
      cur = next
    }
    return cur
  }
  for (;;) {
    blank()
    if (i >= text.length) return root
    if (text[i] === '[') {
      const many = text[i + 1] === '['
      i += many ? 2 : 1
      const path = key()
      if (text.slice(i, i + (many ? 2 : 1)) !== (many ? ']]' : ']')) fail('expected ]')
      i += many ? 2 : 1
      endOfLine()
      const parent = descend(root, path.slice(0, -1))
      const last = path[path.length - 1]!
      if (many) {
        const list = parent[last] ?? (parent[last] = [])
        if (!Array.isArray(list)) fail(`${last} is not an array of tables`)
        table = {}
        ;(list as Value[]).push(table)
      } else {
        table = descend(parent, [last])
      }
    } else {
      assign(table, key())
      endOfLine()
    }
  }
}

const keyText = (k: string) => (BARE.test(k) ? k : JSON.stringify(k))

/** Whether the setting at a dotted path (array indices left out) is a
 * float, so a whole number is written `1.0`. */
export type IsFloat = (path: string) => boolean

function valueText(v: Value, path: string, isFloat: IsFloat): string {
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'boolean') return String(v)
  if (typeof v === 'number') return Number.isInteger(v) && isFloat(path) ? v.toFixed(1) : String(v)
  if (Array.isArray(v)) return `[${v.map((x) => valueText(x, path, isFloat)).join(', ')}]`
  const parts = Object.entries(v)
    .filter((e): e is [string, Value] => e[1] !== undefined)
    .map(([k, x]) => `${keyText(k)} = ${valueText(x, `${path}.${k}`, isFloat)}`)
  return parts.length ? `{ ${parts.join(', ')} }` : '{}'
}

const isTableList = (v: Value): v is Doc[] => Array.isArray(v) && v.length > 0 && v.every(isTable)

/** `doc` as TOML, in the layout the server writes: a table's values, then
 * its sub-tables and arrays of tables. Settings set to `undefined` are left
 * out. */
export function stringifyToml(doc: Doc, isFloat: IsFloat = () => false): string {
  const out: string[] = []
  const hasTables = (t: Doc) => Object.values(t).some((v) => v !== undefined && (isTable(v) || isTableList(v)))
  /** `t`'s values under `header` (always for an array entry, otherwise only
   * when it has values or nothing else would show it), then its tables. */
  const write = (t: Doc, path: string[], header?: string, always = false) => {
    const lines = Object.entries(t)
      .filter((e): e is [string, Value] => e[1] !== undefined && !isTable(e[1]) && !isTableList(e[1]))
      .map(([k, v]) => `${keyText(k)} = ${valueText(v, [...path, k].join('.'), isFloat)}`)
    const head = header !== undefined && (always || lines.length > 0 || !hasTables(t)) ? [header] : []
    if (head.length + lines.length > 0) out.push(...head, ...lines, '')
    for (const [k, v] of Object.entries(t)) {
      if (v === undefined) continue
      const sub = [...path, k]
      const name = sub.map(keyText).join('.')
      if (isTable(v)) write(v, sub, `[${name}]`)
      else if (isTableList(v)) for (const item of v) write(item, sub, `[[${name}]]`, true)
    }
  }
  write(doc, [])
  while (out[out.length - 1] === '') out.pop()
  return out.length ? `${out.join('\n')}\n` : ''
}
