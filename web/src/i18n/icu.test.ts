import { describe, expect, it } from 'vitest'
import { parse, render, type Params } from './icu.ts'

const fmt = (message: string, params: Params = {}, locale = 'en') => render(parse(message), params, locale)

describe('ICU messages', () => {
  it('fills parameters as given, without digit grouping', () => {
    expect(fmt('Linked to {reflector}', { reflector: 'US-KCWide' })).toBe('Linked to US-KCWide')
    expect(fmt('TG {tg}', { tg: 3131360 })).toBe('TG 3131360')
    expect(fmt('{a}{b}', { a: 'x' })).toBe('x')
  })

  it('formats number arguments and # for the locale', () => {
    expect(fmt('{n, number} calls', { n: 1234 })).toBe('1,234 calls')
    expect(fmt('{n, number} calls', { n: 1234.5 }, 'de')).toBe('1.234,5 calls')
    expect(fmt('{n, plural, other {# calls}}', { n: 1500 })).toBe('1,500 calls')
  })

  it('picks English plural forms, exact matches first', () => {
    const m = '{n, plural, =0 {none} one {# call} other {# calls}}'
    expect([0, 1, 2, 11].map((n) => fmt(m, { n }))).toEqual(['none', '1 call', '2 calls', '11 calls'])
  })

  it('picks Polish one, few and many forms', () => {
    const m = '{n, plural, one {# połączenie} few {# połączenia} many {# połączeń} other {# połączenia}}'
    expect([1, 2, 5, 22, 25].map((n) => fmt(m, { n }, 'pl'))).toEqual([
      '1 połączenie',
      '2 połączenia',
      '5 połączeń',
      '22 połączenia',
      '25 połączeń',
    ])
  })

  it('picks all six Arabic forms', () => {
    const m = '{n, plural, zero {zero} one {one} two {two} few {few} many {many} other {other}}'
    expect([0, 1, 2, 3, 11, 100].map((n) => fmt(m, { n }, 'ar'))).toEqual(['zero', 'one', 'two', 'few', 'many', 'other'])
  })

  it('falls back to other for a form the message lacks', () => {
    expect(fmt('{n, plural, one {# call} other {# calls}}', { n: 3 }, 'pl')).toBe('3 calls')
  })

  it('selects, with other for anything else and no prototype lookups', () => {
    const m = '{dir, select, ahead {ahead} other {behind}}'
    expect(fmt(m, { dir: 'ahead' })).toBe('ahead')
    expect(fmt(m, { dir: 'constructor' })).toBe('behind')
    expect(fmt(m)).toBe('behind')
  })

  it('formats ordinals', () => {
    const m = '{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}'
    expect([1, 2, 3, 4, 11, 21].map((n) => fmt(m, { n }))).toEqual(['1st', '2nd', '3rd', '4th', '11th', '21st'])
  })

  it('nests, # meaning the nearest plural even inside a select', () => {
    const m = '{total, plural, one {# call in {minutes, plural, =60 {the last hour} other {# min}}} other {# calls, {kind, select, rf {# by radio} other {#}}}}'
    expect(fmt(m, { total: 1, minutes: 60 })).toBe('1 call in the last hour')
    expect(fmt(m, { total: 1, minutes: 5 })).toBe('1 call in 5 min')
    expect(fmt(m, { total: 3, kind: 'rf' })).toBe('3 calls, 3 by radio')
    expect(fmt(m, { total: 3, kind: 'net' })).toBe('3 calls, 3')
  })

  it('keeps # literal outside a plural, and empty options empty', () => {
    expect(fmt('Room #{n}', { n: 4 })).toBe('Room #4')
    expect(fmt('{n, plural, =0 {} other {# more}}', { n: 0 })).toBe('')
  })

  it("follows ICU's apostrophe rules", () => {
    expect(fmt("Can't reach the hotspot")).toBe("Can't reach the hotspot")
    expect(fmt("It''s {x}", { x: 'on' })).toBe("It's on")
    expect(fmt("'{literal}' and {x}", { x: 'y' })).toBe('{literal} and y')
    expect(fmt("{n, plural, other {'#' is #}}", { n: 2 })).toBe('# is 2')
    expect(fmt("'{unterminated")).toBe('{unterminated')
  })

  it('rejects malformed messages', () => {
    for (const bad of ['{', '{n', '}', '{n, plural, one {x}}', '{n, plural one {x} other {y}}', '{n, plural, one x other {y}}', '{n, plural, other {x}', '{n, plural, other {x', '{n, date}', '{n, number, x}', '{ }']) {
      expect(() => parse(bad), bad).toThrow(SyntaxError)
    }
  })
})
