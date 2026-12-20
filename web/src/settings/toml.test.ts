import { describe, expect, it } from 'vitest'
import fixture from '../fixtures/config-redacted.toml?raw'
import schemaJson from '../fixtures/config-schema.json'
import { floatPaths, type Schema } from './schema.ts'
import { isTable, parseToml, stringifyToml, TomlError } from './toml.ts'

const schema = schemaJson as unknown as Schema

describe('parseToml', () => {
  it("reads the server's own output (GET /api/v1/config)", () => {
    const doc = parseToml(fixture)
    expect(doc.station).toMatchObject({ callsign: 'N0CALL', dmr_id: 1234567, latitude: 39.7817 })
    expect(isTable(doc.station) && doc.station.cw_id).toEqual({ enabled: true, interval_min: 10, callsign: 'N0CALL/P' })
    const dmr = doc.dmr as { networks: { name: string; password: string; type_rewrite: number[][] }[] }
    expect(dmr.networks.map((n) => n.name)).toEqual(['BM', 'TGIF'])
    expect(dmr.networks[0]!.password).toBe('********')
    expect(dmr.networks[0]!.type_rewrite).toEqual([[1, 9990, 1, 9990, 1]])
    expect((doc.web as { tls: { extra_names: unknown[] } }).tls.extra_names).toEqual([])
  })

  it('writes it back byte for byte, in the same layout', () => {
    expect(stringifyToml(parseToml(fixture), floatPaths(schema))).toBe(fixture.endsWith('\n') ? fixture : `${fixture}\n`)
  })

  it('reads what a hand-written file holds', () => {
    const doc = parseToml(`# a comment
top = 'literal \\n kept'   # trailing
[a]
dotted.key = -1_000
float = 1.5e3
esc = "tab\\tquote\\" \\u00e9 \\U0001F600 \\\\"
inline = { x = 1, "y z" = [ ] }
empty = {}
list = [
  1, # one
  2,
]
["quoted key"]
yes = true
no = false
[[a.items]]
n = 1
[[a.items]]
n = 2
[a.items.sub]
deep = "x"
`)
    expect(doc.top).toBe('literal \\n kept')
    expect(doc.a).toMatchObject({
      dotted: { key: -1000 },
      float: 1500,
      esc: 'tab\tquote" é 😀 \\',
      inline: { x: 1, 'y z': [] },
      empty: {},
      list: [1, 2],
      items: [{ n: 1 }, { n: 2, sub: { deep: 'x' } }],
    })
    expect(doc['quoted key']).toEqual({ yes: true, no: false })
  })

  it.each([
    ['a = "open', 'unterminated string'],
    ['a = "bad \\q"', 'bad escape'],
    ['a = "bad \\u12"', 'bad escape'],
    ['a = """x"""', 'multi-line strings are not supported'],
    ['a = [1 2]', 'expected , or ] in an array'],
    ['a = { x = 1 y = 2 }', 'expected , or } in an inline table'],
    ['a = 1979-05-27', 'expected a value'],
    ['a 1', 'expected ='],
    ['= 1', 'expected a key'],
    ['a = 1 b', 'expected the end of the line'],
    ['a = 1\na = 2', 'duplicate key a'],
    ['a = 1\n[a.b]', 'a is not a table'],
    ['[a\nx = 1', 'expected ]'],
    ['a = 1\n[[a]]', 'a is not an array of tables'],
  ])('refuses %j: %s', (text, message) => {
    expect(() => parseToml(text)).toThrow(message)
  })

  it('says on which line the mistake is', () => {
    try {
      parseToml('a = 1\nb = 2\nc = ?')
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(TomlError)
      expect((e as TomlError).line).toBe(3)
    }
  })
})

describe('stringifyToml', () => {
  it('leaves out unset settings, quotes odd keys and writes floats as floats', () => {
    const text = stringifyToml(
      { a: { x: undefined, 'odd key': 'v', lat: 0, list: [{ y: 1 }], t: { u: { v: true } }, inl: [{ z: undefined, w: 2 }, 3] }, n: 1 },
      (p) => p === 'a.lat',
    )
    expect(text).toBe(`n = 1

[a]
"odd key" = "v"
lat = 0.0
inl = [{ w = 2 }, 3]

[[a.list]]
y = 1

[a.t.u]
v = true
`)
    expect(stringifyToml({})).toBe('')
    expect(stringifyToml({ e: {}, f: [{}], g: [{}, { h: {} }] })).toBe('[e]\n\n[[f]]\n\n[[g]]\n\n[[g]]\n\n[g.h]\n')
    expect(stringifyToml({ i: [{ k: {} }] }).includes('{}')).toBe(false)
    expect(stringifyToml({ x: { y: {} } }, undefined)).toBe('[x.y]\n')
    expect(stringifyToml({ v: [{ a: {} }, 1] as never })).toBe('v = [{ a = {} }, 1]\n')
  })

  it('round-trips what it writes', () => {
    const doc = { s: { a: 'é "q" \n', b: [1, 2], c: { d: [[1, 2]] } } }
    expect(parseToml(stringifyToml(doc))).toEqual(doc)
  })
})
