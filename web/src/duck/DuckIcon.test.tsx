import { render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { hex, NON_TEXT, parseTokens, ratio, resolve, type Scheme } from '../contrast.ts'
import DuckIcon, { WHIP } from './DuckIcon.tsx'

// Vitest stubs CSS imports, so read the file (tests run from web/).
const tokens = parseTokens(readFileSync('src/tokens.css', 'utf8'))
const SCHEMES: Scheme[] = ['light', 'dark']

describe('the duck icon (#369)', () => {
  it('is a vector drawing that fills its button, hidden from assistive tech', () => {
    const svg = render(<DuckIcon />).container.querySelector('svg')!
    expect(svg).toHaveAttribute('width', '100%')
    expect(svg).toHaveAttribute('height', '100%')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg.querySelector('image')).toBeNull()
    expect(svg.querySelector('[data-part="whip"]')).toHaveAttribute('fill', WHIP)
  })

  it.each(SCHEMES)('stands out on the %s theme: rust whip and outline both 3:1', (scheme) => {
    for (const bg of ['page', 'surface']) {
      const behind = resolve(tokens, bg, scheme)
      expect(ratio(hex(WHIP), behind), `whip on --${bg}`).toBeGreaterThanOrEqual(NON_TEXT)
      expect(ratio(resolve(tokens, 'fg', scheme), behind), `outline on --${bg}`).toBeGreaterThanOrEqual(NON_TEXT)
    }
  })
})
