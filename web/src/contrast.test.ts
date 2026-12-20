import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  check,
  colour,
  hex,
  luminance,
  mix,
  NON_TEXT,
  PAIRS,
  parseTokens,
  ratio,
  resolve,
  TEXT,
} from './contrast.ts'

// Vitest stubs CSS imports, so read the file (tests run from web/).
const tokens = parseTokens(readFileSync('src/tokens.css', 'utf8'))

describe('contrast helpers', () => {
  it('computes WCAG ratios', () => {
    expect(ratio(hex('#000'), hex('#fff'))).toBeCloseTo(21, 5)
    expect(ratio(hex('#fff'), hex('#fff'))).toBe(1)
    // The textbook mid-grey: #767676 is the lightest grey with 4.5:1 on white.
    expect(ratio(hex('#767676'), hex('#ffffff'))).toBeGreaterThanOrEqual(4.5)
    expect(ratio(hex('#777777'), hex('#ffffff'))).toBeLessThan(4.5)
    expect(luminance(hex('#ffffff'))).toBe(1)
  })

  it('resolves light-dark() and var() per scheme', () => {
    const t = parseTokens(':root {\n  --a: light-dark(#111111, #eeeeee);\n  /* a comment: --a: #000000; */\n  --b: var(--a);\n  --c: #abc;\n}')
    expect(resolve(t, 'b', 'light')).toEqual([17, 17, 17])
    expect(resolve(t, 'b', 'dark')).toEqual([238, 238, 238])
    expect(resolve(t, 'c', 'dark')).toEqual([170, 187, 204])
    expect(resolve(t, '#000000', 'light')).toEqual([0, 0, 0])
    expect(colour(t, { mix: 'a', over: '#ffffff', amount: 0.5 }, 'light')).toEqual(mix([17, 17, 17], [255, 255, 255], 0.5))
  })

  it('rejects unknown tokens, cycles and other colour syntaxes', () => {
    const t = parseTokens(':root {\n  --x: var(--y);\n  --y: var(--x);\n  --z: rgb(0 0 0);\n}')
    expect(() => resolve(t, 'nope', 'light')).toThrow('unknown token --nope')
    expect(() => resolve(t, 'x', 'light')).toThrow('token cycle')
    expect(() => resolve(t, 'z', 'light')).toThrow('not a hex colour')
    expect(parseTokens('body { color: red; }').size).toBe(0)
  })
})

describe('design tokens meet WCAG 2.2 AA in both themes (decision 54)', () => {
  const results = check(tokens)

  it('checks every pair in both schemes', () => {
    expect(results).toHaveLength(PAIRS.length * 2)
    expect(PAIRS.some((p) => p.min === TEXT)).toBe(true)
    expect(PAIRS.some((p) => p.min === NON_TEXT)).toBe(true)
  })

  const name = (c: (typeof PAIRS)[number]['fg']) =>
    typeof c === 'string' ? c : `${c.mix} at ${c.amount * 100} % over ${c.over}`
  for (const r of results) {
    it(`${r.scheme}: ${name(r.fg)} on ${name(r.bg)} ≥ ${r.min}:1 (${r.where})`, () => {
      // No rounding: WCAG thresholds are exact (4.497:1 fails 4.5:1).
      expect(r.ratio, `${r.ratio.toFixed(3)}:1`).toBeGreaterThanOrEqual(r.min)
    })
  }
})
