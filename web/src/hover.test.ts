// Touch screens keep :hover on the last tapped element, so a tapped icon
// button would keep its hover background. Every :hover rule sits inside
// `@media (hover: hover)`, where a pointer can really hover.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Every .css file under `dir`. */
function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return cssFiles(path)
    return e.name.endsWith('.css') ? [path] : []
  })
}

/** The selectors with `:hover` that are not inside `@media (hover: hover)`. */
function bareHovers(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const stack: boolean[] = []
  const bare: string[] = []
  let prelude = ''
  for (const ch of text) {
    if (ch === '{') {
      const head = prelude.trim()
      const hoverMedia = /^@media[^{]*\(hover:\s*hover\)/.test(head)
      if (head.includes(':hover') && !head.startsWith('@') && !stack.some(Boolean)) bare.push(head)
      stack.push(hoverMedia)
      prelude = ''
    } else if (ch === '}') {
      stack.pop()
      prelude = ''
    } else if (ch === ';') {
      prelude = ''
    } else {
      prelude += ch
    }
  }
  return bare
}

describe('hover styles', () => {
  it('finds a bare :hover and accepts one inside @media (hover: hover)', () => {
    expect(bareHovers('.a:hover { color: red; }')).toEqual(['.a:hover'])
    expect(bareHovers('@media (hover: hover) { .a:hover { color: red; } }')).toEqual([])
    expect(bareHovers('@media (min-width: 600px) { @media (hover: hover) { .a:hover { x: y; } } }')).toEqual([])
    expect(bareHovers('@media (min-width: 600px) { .a:hover { x: y; } }')).toEqual(['.a:hover'])
    expect(bareHovers('/* .a:hover { } */ .b { x: y; }')).toEqual([])
  })

  it('applies hover styles only where a pointer can hover', () => {
    const files = cssFiles('src')
    expect(files.length).toBeGreaterThan(3)
    const bare = files.flatMap((f) => bareHovers(readFileSync(f, 'utf8')).map((s) => `${f}: ${s}`))
    expect(bare).toEqual([])
  })
})
