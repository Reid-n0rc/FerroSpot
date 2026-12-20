import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import DuckIcon from './DuckIcon.tsx'

describe('the duck icon (#369)', () => {
  it('is a vector drawing that fills its button, hidden from assistive tech', () => {
    const svg = render(<DuckIcon />).container.querySelector('svg')!
    expect(svg).toHaveAttribute('width', '100%')
    expect(svg).toHaveAttribute('height', '100%')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg.querySelector('image')).toBeNull()
  })

  it('takes every colour from the theme tokens (contrast.ts checks them)', () => {
    const svg = render(<DuckIcon />).container.querySelector('svg')!
    expect(svg.querySelector('[data-part="body"]')).toHaveAttribute('fill', 'var(--duck-body)')
    const paints = [...svg.querySelectorAll('[fill], [stroke]')].flatMap((el) =>
      ['fill', 'stroke'].map((a) => el.getAttribute(a)).filter((v): v is string => v !== null),
    )
    expect(paints.every((p) => /^var\(--duck-[a-z]+\)$/.test(p))).toBe(true)
  })
})
