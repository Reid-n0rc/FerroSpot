import { describe, expect, it } from 'vitest'
import type { ConfigDiagnostic, ListLine } from '../../api.ts'
import { entryCount, ownErrors, toLines } from './own.ts'
import { HOSTFILE_ROWS } from './rows.ts'

const m17 = HOSTFILE_ROWS.find((r) => r.id === 'm17')!.own!
const on = (list_line?: ListLine, message = 'line 9: the hotspot’s own words'): ConfigDiagnostic => ({ path: m17.path, message, list_line })

describe('your own entries, as lines (#740)', () => {
  it('holds one line each, without the empty lines at the end', () => {
    expect(toLines('')).toEqual([])
    expect(toLines(' \n\n')).toEqual([])
    expect(toLines('M17-ABC a.example 17000\r\n\n# note\n  \n')).toEqual(['M17-ABC a.example 17000', '', '# note'])
  })

  it('counts the entries, not the notes or the empty lines', () => {
    expect(entryCount([])).toBe(0)
    expect(entryCount(['M17-ABC a.example 17000', '', '  # note', ' M17-DEF b.example 17000'])).toBe(2)
  })
})

describe('the hotspot’s findings on a box, in the page’s words (#740)', () => {
  it('words each kind with its line, from the fields beside the message', () => {
    const found = ownErrors(
      [
        on({ kind: 'shape', line: 1 }),
        on({ kind: 'name', line: 2, value: 'm17-abc' }),
        on({ kind: 'address', line: 3, value: 'bad_host' }),
        on({ kind: 'port', line: 4, value: '70000' }),
        on({ kind: 'repeat', line: 5, value: 'M17-ABC', other_line: 2 }),
        on({ kind: 'size', line: 1200 }),
      ],
      m17,
    )
    expect(found.total).toBe(6)
    expect(found.items).toEqual([
      { line: 1, text: 'Line 1: expected name, address, port.' },
      { line: 2, text: 'Line 2: “m17-abc” can\'t be used as a name here. Use a capital letter, then 5 or 6 capital letters, digits or hyphens, like M17-ABC.' },
      { line: 3, text: 'Line 3: “bad_host” isn\'t an address. Use a hostname or an IP address.' },
      { line: 4, text: 'Line 4: the port must be a number from 1 to 65535.' },
      { line: 5, text: 'Line 5: M17-ABC is already on line 2.' },
      { line: 1200, text: 'Line 1,200: too long.' },
    ])
  })

  it('counts the lines the hotspot only counted, and words the whole list', () => {
    expect(ownErrors([on({ kind: 'port', line: 1 }), on({ kind: 'more', count: 3 })], m17)).toEqual({
      items: [{ line: 1, text: 'Line 1: the port must be a number from 1 to 65535.' }],
      total: 4,
    })
    expect(ownErrors([on({ kind: 'too_many', count: 200 })], m17)).toEqual({
      items: [{ line: undefined, text: 'Too many entries: this list takes at most 200.' }],
      total: 1,
    })
    expect(ownErrors([], m17)).toEqual({ items: [], total: 0 })
  })

  it('keeps the hotspot’s sentence for a kind it doesn’t know, or a finding without a line', () => {
    expect(ownErrors([on({ kind: 'module', line: 9 }), on(undefined, 'must be a list')], m17).items).toEqual([
      { line: 9, text: 'line 9: the hotspot’s own words.' },
      { text: 'must be a list.' },
    ])
  })
})
