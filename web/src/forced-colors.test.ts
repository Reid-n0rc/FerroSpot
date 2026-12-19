import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Vitest stubs CSS imports, so read the files (tests run from web/).
const css = readFileSync('src/forced-colors.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const main = readFileSync('src/main.tsx', 'utf8')

describe('forced-colors.css (#311)', () => {
  it('only applies in forced-colours mode', () => {
    const outside = css.replace(/@media \(forced-colors: active\) \{[\s\S]*\n\}\n?/, '').trim()
    expect(outside).toBe('')
    expect(css).toContain('@media (forced-colors: active)')
  })

  it('uses only system colours', () => {
    const values = [...css.matchAll(/(?:background|border(?:-[a-z-]+)?|color):\s*([^;]+);/g)].map((m) => m[1]!)
    expect(values.length).toBeGreaterThan(0)
    for (const v of values) expect(v, v).toMatch(/^(?:[\d.]+rem solid |1px solid )?(CanvasText|GrayText|Highlight|HighlightText)$/)
  })

  it('loads after the other style sheets, so it wins at equal specificity', () => {
    const order = [...main.matchAll(/^import '\.\/(.+\.css)'/gm)].map((m) => m[1])
    expect(order.at(-1)).toBe('forced-colors.css')
  })
})
