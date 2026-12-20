import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  check,
  colour,
  deltaE2000,
  hex,
  HUED_MODES,
  labAs,
  luminance,
  MACHADO,
  mix,
  MODE_DE,
  modeDistances,
  NON_TEXT,
  PAIRS,
  parseTokens,
  ratio,
  resolve,
  STRIPED_MODES,
  TEXT,
  VISIONS,
} from './contrast.ts'

// Vitest stubs CSS imports, so read the file (tests run from web/).
const tokens = parseTokens(readFileSync('src/tokens.css', 'utf8'))

describe('the rusty duck (#369)', () => {
  // A non-text graphic (WCAG 1.4.11): a dark duck on light, a white one on dark.
  it.each(['light', 'dark'] as const)('its body is 3:1 on the page and the cards, %s', (scheme) => {
    for (const bg of ['page', 'surface', 'raised']) {
      expect(ratio(resolve(tokens, 'duck-body', scheme), resolve(tokens, bg, scheme)), bg).toBeGreaterThanOrEqual(NON_TEXT)
    }
    expect(PAIRS.filter((p) => p.fg === 'duck-body').map((p) => p.bg)).toEqual(['page', 'surface', 'raised'])
  })

  it('is dark on the light theme and light on the dark one', () => {
    expect(luminance(resolve(tokens, 'duck-body', 'light'))).toBeLessThan(0.1)
    expect(luminance(resolve(tokens, 'duck-body', 'dark'))).toBeGreaterThan(0.7)
  })

  // Its speech bubble (#372): text on the fill, the fill against the page.
  it.each(['light', 'dark'] as const)('its bubble text is 4.5:1 and its fill 3:1 on the page and cards, %s', (scheme) => {
    const fill = resolve(tokens, 'duck-bubble-bg', scheme)
    expect(ratio(resolve(tokens, 'duck-bubble-fg', scheme), fill)).toBeGreaterThanOrEqual(TEXT)
    for (const bg of ['page', 'surface', 'raised']) {
      expect(ratio(fill, resolve(tokens, bg, scheme)), bg).toBeGreaterThanOrEqual(NON_TEXT)
    }
    expect(PAIRS.filter((p) => p.fg === 'duck-bubble-bg').map((p) => p.bg)).toEqual(['page', 'surface', 'raised'])
    expect(PAIRS.some((p) => p.fg === 'duck-bubble-fg' && p.bg === 'duck-bubble-bg' && p.min === TEXT)).toBe(true)
  })

  // It reads as a UI element: the inverse surface pair, edged in the duck's rust.
  it.each(['light', 'dark'] as const)('its rust edge is 3:1 on the page and the cards, %s', (scheme) => {
    for (const bg of ['page', 'surface', 'raised']) {
      expect(ratio(resolve(tokens, 'duck-bubble-edge', scheme), resolve(tokens, bg, scheme)), bg).toBeGreaterThanOrEqual(NON_TEXT)
    }
    expect(PAIRS.filter((p) => p.fg === 'duck-bubble-edge').map((p) => p.bg)).toEqual(['page', 'surface', 'raised'])
  })

  it('uses the UI\'s inverse pair and the duck\'s rust, not tokens of its own', () => {
    expect(tokens.get('duck-bubble-bg')).toBe('var(--fg)')
    expect(tokens.get('duck-bubble-fg')).toBe('var(--surface)')
    expect(tokens.get('duck-bubble-edge')).toBe('var(--duck-accent)')
  })

  it('has a dark bubble with light text on the light theme, and the reverse on the dark one', () => {
    expect(luminance(resolve(tokens, 'duck-bubble-bg', 'light'))).toBeLessThan(0.1)
    expect(luminance(resolve(tokens, 'duck-bubble-fg', 'light'))).toBeGreaterThan(0.7)
    expect(luminance(resolve(tokens, 'duck-bubble-bg', 'dark'))).toBeGreaterThan(0.7)
    expect(luminance(resolve(tokens, 'duck-bubble-fg', 'dark'))).toBeLessThan(0.1)
  })
})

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

describe('colour-vision helpers', () => {
  it('matches the CIEDE2000 reference pairs (Sharma, Wu and Dalal 2005)', () => {
    const cases: [[number, number, number], [number, number, number], number][] = [
      [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
      [[50, 0, 0], [50, -1, 2], 2.3669],
      [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
      [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
      [[50, -0.001, 2.49], [50, 0.0009, -2.49], 4.8045],
      [[50, 2.5, 0], [73, 25, -18], 27.1492],
      [[50, 2.5, 0], [56, -27, -3], 31.903],
      [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
      [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
    ]
    for (const [a, b, want] of cases) {
      expect(deltaE2000(a, b)).toBeCloseTo(want, 4)
      expect(deltaE2000(b, a)).toBeCloseTo(want, 4)
    }
    expect(deltaE2000([50, 0, 0], [50, 0, 0])).toBe(0)
  })

  it('converts sRGB to L*a*b* and keeps greys grey in every simulation', () => {
    const white = labAs(hex('#ffffff'))
    expect(white[0]).toBeCloseTo(100, 2)
    expect(Math.abs(white[1]) + Math.abs(white[2])).toBeLessThan(0.05)
    expect(labAs(hex('#000000'))).toEqual([0, 0, 0])
    for (const m of Object.values(MACHADO)) for (const row of m) expect(row[0] + row[1] + row[2]).toBeCloseTo(1, 3)
    for (const v of VISIONS) expect(deltaE2000(labAs(hex('#777777'), v), labAs(hex('#777777')))).toBeLessThan(0.5)
  })

  it('reproduces the confusions it guards against (the hues before #312)', () => {
    // Light D-Star #9a5b00 and M17 #b93e0b: apart for most, one colour for deuteranopes.
    const [dstar, m17, nxdn] = [hex('#9a5b00'), hex('#b93e0b'), hex('#be185d')]
    const de = (a: typeof dstar, b: typeof dstar, v: (typeof VISIONS)[number]) => deltaE2000(labAs(a, v), labAs(b, v))
    expect(de(dstar, m17, 'normal')).toBeGreaterThan(15)
    expect(de(dstar, m17, 'deuteranopia')).toBeLessThan(2)
    expect(de(dstar, m17, 'protanopia')).toBeLessThan(5)
    // M17 and NXDN fell together for tritanopes.
    expect(de(nxdn, m17, 'tritanopia')).toBeLessThan(3)
  })
})

describe('mode hues stay apart with colour-blindness (#312)', () => {
  const results = modeDistances(tokens)

  it('stripes exactly the modes contrast.ts counts as striped', () => {
    const shell = readFileSync('src/shell.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const block = /((?:\[data-mode='[a-z0-9]+'\],?\s*)+)\{\s*--mode-mask:/.exec(shell)?.[1] ?? ''
    expect([...block.matchAll(/data-mode='([a-z0-9]+)'/g)].map((m) => m[1])).toEqual([...STRIPED_MODES])
    expect(shell).toMatch(/\.mode-tag::before \{[^}]*mask-image: var\(--mode-mask, none\)/)
    expect(readFileSync('src/index.css', 'utf8')).toMatch(/\.heartbeat-bar span\[data-mode\] \{[^}]*mask-image: var\(--mode-mask, none\)/)
  })

  it('checks every pair of modes in four visions and both schemes', () => {
    const pairs = (HUED_MODES.length * (HUED_MODES.length - 1)) / 2
    expect(results).toHaveLength(pairs * VISIONS.length * 2)
    // Each confusable pair has one striped and one solid mode.
    for (const [a, b] of [['dstar', 'm17'], ['p25', 'nxdn'], ['dmr', 'ysf']])
      expect(STRIPED_MODES.includes(a!)).not.toBe(STRIPED_MODES.includes(b!))
    expect(results.filter((r) => r.vision === 'normal').every((r) => r.min === MODE_DE.normal)).toBe(true)
  })

  for (const r of results) {
    it(`${r.scheme}, ${r.vision}: ${r.a} and ${r.b} at least ΔE ${r.min}`, () => {
      expect(r.de, `ΔE2000 ${r.de.toFixed(2)}`).toBeGreaterThanOrEqual(r.min)
    })
  }
})
