// WCAG 2.2 contrast of the design tokens (decision 54, docs/ux.md →
// Accessibility standard). Pure helpers plus the list of colour pairs the UI
// really draws, checked in both themes by contrast.test.ts, so a token
// change that breaks contrast fails CI.

export type Scheme = 'light' | 'dark'
export type Rgb = readonly [number, number, number]

/** Text: 4.5:1 (WCAG 1.4.3). Large text, icons, borders, focus rings and
 * chart marks: 3:1 (WCAG 1.4.3 large, 1.4.11). */
export const TEXT = 4.5
export const NON_TEXT = 3

/** A colour in a pair: a token name (`fg`, without the dashes), a hex
 * literal, or a token drawn at an opacity over another colour (the way
 * `opacity` or `color-mix()` paints it). */
export type Colour = string | { mix: string; over: string; amount: number }

export interface Pair {
  fg: Colour
  bg: Colour
  /** Minimum ratio: TEXT or NON_TEXT. */
  min: number
  /** Where the UI draws it (selector or component). */
  where: string
}

/** Custom properties of `:root` in tokens.css: name (no dashes) → value. */
export function parseTokens(css: string): Map<string, string> {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const root = /:root\s*\{([\s\S]*?)\n\}/.exec(bare)?.[1] ?? ''
  const tokens = new Map<string, string>()
  for (const m of root.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) tokens.set(m[1]!, m[2]!.trim())
  return tokens
}

export function hex(value: string): Rgb {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())
  if (!m) throw new Error(`not a hex colour: ${value}`)
  const digits = m[1]!
  const h = digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb
}

/** A token's colour in one scheme: follows `var()` and picks the
 * `light-dark()` side. */
export function resolve(tokens: Map<string, string>, name: string, scheme: Scheme, seen: string[] = []): Rgb {
  if (name.startsWith('#')) return hex(name)
  const value = tokens.get(name)
  if (value === undefined) throw new Error(`unknown token --${name}`)
  if (seen.includes(name)) throw new Error(`token cycle: ${[...seen, name].join(' → ')}`)
  const ld = /^light-dark\(\s*([^,]+),\s*([^)]+)\)$/.exec(value)
  const v = ld ? ld[scheme === 'light' ? 1 : 2]!.trim() : value
  const ref = /^var\(--([a-z0-9-]+)\)$/.exec(v)
  return ref ? resolve(tokens, ref[1]!, scheme, [...seen, name]) : hex(v)
}

/** `amount` of `a` over `b`, as sRGB blending paints it. */
export function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  return a.map((c, i) => Math.round(c * amount + b[i]! * (1 - amount))) as unknown as Rgb
}

export function colour(tokens: Map<string, string>, c: Colour, scheme: Scheme): Rgb {
  if (typeof c === 'string') return resolve(tokens, c, scheme)
  return mix(colour(tokens, c.mix, scheme), colour(tokens, c.over, scheme), c.amount)
}

/** WCAG 2.x relative luminance. */
export function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

export function ratio(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)]
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

const SURFACES = ['page', 'surface', 'raised'] as const
const MODES = ['dmr', 'ysf', 'dstar', 'p25', 'nxdn', 'm17', 'other'] as const
const on = (fg: Colour, bgs: readonly string[], min: number, where: string): Pair[] =>
  bgs.map((bg) => ({ fg, bg, min, where }))

/** Every foreground/background pair the UI draws from the tokens. Add a row
 * when a component puts a token on a new background. */
export const PAIRS: readonly Pair[] = [
  // Text.
  ...on('fg', [...SURFACES, 'sunken', 'hover', 'accent-bg'], TEXT, 'body text, inputs, hovered and live rows'),
  ...on('muted', [...SURFACES, 'sunken', 'hover', 'accent-bg', 'pending-bg'], TEXT, 'secondary text, hints, timestamps'),
  ...on('accent', [...SURFACES, 'sunken', 'hover', 'accent-bg'], TEXT, 'links, selected nav item and chip, palette selection'),
  { fg: 'on-accent', bg: 'accent-solid', min: TEXT, where: '.button.primary, pressed .button' },
  { fg: 'on-solid', bg: 'rx-solid', min: TEXT, where: 'RX on-air label' },
  { fg: 'on-solid', bg: 'tx-solid', min: TEXT, where: 'TX on-air label' },
  ...(['ok', 'warn', 'error', 'pending'] as const).flatMap((t) => [
    { fg: `${t}-fg`, bg: `${t}-bg`, min: TEXT, where: `.pill[data-tone=${t}], banners` },
    ...on(`${t}-fg`, SURFACES, TEXT, `${t} text and badges on cards and sheets`),
  ]),
  { fg: 'rx-fg', bg: 'rx-bg', min: TEXT, where: 'RX chip' },
  { fg: 'tx-fg', bg: 'tx-bg', min: TEXT, where: 'TX chip' },
  ...MODES.flatMap((m) => on(`mode-${m}`, [...SURFACES, 'hover', 'accent-bg'], TEXT, `.mode-tag[data-mode=${m}] in cards, rows and the live row`)),
  { fg: { mix: 'fg', over: 'muted', amount: 0.85 }, bg: 'surface', min: TEXT, where: '.caller-name' },
  { fg: { mix: 'fg', over: 'muted', amount: 0.8 }, bg: 'surface', min: TEXT, where: '.now-call .callsign when idle' },
  // Non-text: focus rings, control borders, marks.
  ...on('focus', [...SURFACES, 'sunken', 'hover', 'accent-bg'], NON_TEXT, ':focus-visible ring (2 px, outside or inset)'),
  ...on('border-control', [...SURFACES, 'sunken'], NON_TEXT, 'input, select and checkbox borders (WCAG 1.4.11)'),
  { fg: '#ffffff', bg: 'border-control', min: NON_TEXT, where: '.switch thumb, off (demo prototypes)' },
  { fg: '#ffffff', bg: 'accent-solid', min: NON_TEXT, where: '.switch thumb, on (demo prototypes)' },
  ...on('accent', ['surface', 'accent-bg'], NON_TEXT, 'pressed chip border, sparkline, selected pager dot'),
  ...on('muted', ['surface', 'page'], NON_TEXT, 'unselected pager dot, icons'),
  ...on('accent-solid', ['surface', 'raised'], NON_TEXT, 'checkbox fill (accent-color), primary button'),
  ...MODES.flatMap((m) => on(`mode-${m}`, ['surface'], NON_TEXT, `heartbeat bar and mode swatch, ${m}`)),
  ...(['ok', 'warn', 'error'] as const).flatMap((t) => on(`${t}-fg`, ['surface'], NON_TEXT, `${t} tone icon, invalid-field outline`)),
]

export interface Checked extends Pair {
  scheme: Scheme
  ratio: number
}

/** Every pair in both schemes, with its ratio. */
export function check(tokens: Map<string, string>, pairs: readonly Pair[] = PAIRS): Checked[] {
  return pairs.flatMap((p) =>
    (['light', 'dark'] as const).map((scheme) => ({
      ...p,
      scheme,
      ratio: ratio(colour(tokens, p.fg, scheme), colour(tokens, p.bg, scheme)),
    })),
  )
}
