// The brand marks (img/brand/BRAND.md): BrandIcon in the sidebar and sign-in
// card, BrandMark kept for 64 px and up (no screen uses it yet).
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BrandIcon, BrandMark } from './BrandMark.tsx'

describe('BrandIcon', () => {
  it('is decorative by default, square at the given size', () => {
    const { container } = render(<BrandIcon size={22} className="x" />)
    const svg = container.querySelector('svg')!
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).not.toHaveAttribute('role')
    expect(svg).toHaveAttribute('width', '22')
    expect(svg).toHaveAttribute('height', '22')
    expect(svg).toHaveClass('x')
  })

  it('is an image named by its title when given one', () => {
    render(<BrandIcon title="FerroSpot" />)
    const img = screen.getByRole('img', { name: 'FerroSpot' })
    expect(img).toHaveAttribute('width', '32')
    expect(img).not.toHaveAttribute('aria-hidden')
  })

  it('draws the bill and bands in the brand rust, the rest in currentColor', () => {
    const { container } = render(<BrandIcon />)
    const fills = [...container.querySelectorAll('path')].map((p) => p.getAttribute('fill'))
    expect(fills).toContain('var(--brand-rust, #C8501E)')
    expect(fills).toContain('currentColor')
  })
})

describe('BrandMark', () => {
  it('keeps the drawing proportions and is decorative by default', () => {
    const { container } = render(<BrandMark />)
    const svg = container.querySelector('svg')!
    expect(svg).toHaveAttribute('height', '96')
    expect(svg).toHaveAttribute('width', '51.8')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
  })

  it('is an image named by its title when given one', () => {
    render(<BrandMark size={128} title="FerroSpot" />)
    const img = screen.getByRole('img', { name: 'FerroSpot' })
    expect(img).toHaveAttribute('height', '128')
    expect(img).toHaveAttribute('width', '69.0')
  })
})
