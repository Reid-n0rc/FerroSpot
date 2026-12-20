import { describe, expect, it } from 'vitest'
import { boxFree, DUCK_MAX, DUCK_SIZE, duckSize, findSpot, freeStack, layoutOnly, MARGIN, SCAN, samples, type HitTest, type StyleOf } from './place.ts'

const PLAIN = {
  backgroundColor: 'rgba(0, 0, 0, 0)',
  backgroundImage: 'none',
  borderWidth: '0px',
  boxShadow: 'none',
}

/** Inline styles stand in for the computed ones. */
const style: StyleOf = (el) => {
  const s = (el as HTMLElement).style
  return {
    backgroundColor: s.backgroundColor || PLAIN.backgroundColor,
    backgroundImage: s.backgroundImage || PLAIN.backgroundImage,
    borderWidth: s.borderWidth || '0px',
    boxShadow: s.boxShadow || 'none',
  }
}

function page() {
  document.body.innerHTML = `
    <div id="status"></div>
    <main id="main"><div id="grid"><div id="gap"></div><div id="card" style="background-color: rgb(255, 255, 255)">x</div></div></main>`
  const $ = (id: string) => document.getElementById(id)!
  const main = $('main')
  main.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 650, width: 800, height: 600 }) as DOMRect
  return { main, $ }
}

describe('what counts as empty', () => {
  it('accepts plain layout boxes only', () => {
    const el = document.createElement('div')
    expect(layoutOnly(el, style)).toBe(true)
    el.setAttribute('role', 'presentation')
    expect(layoutOnly(el, style)).toBe(true)
    // The phone dashboard's swipe pages are tab panels around empty space.
    el.setAttribute('role', 'tabpanel')
    expect(layoutOnly(el, style)).toBe(true)
    for (const tag of ['button', 'a', 'li', 'img', 'svg', 'nav', 'label']) {
      expect(layoutOnly(document.createElement(tag), style), tag).toBe(false)
    }
  })

  it('rejects text, roles, focusable boxes and anything drawn', () => {
    const make = (f: (el: HTMLElement) => void) => {
      const el = document.createElement('div')
      f(el)
      return el
    }
    const drawn = [
      make((el) => (el.textContent = 'Last heard')),
      make((el) => el.setAttribute('role', 'list')),
      make((el) => el.setAttribute('tabindex', '0')),
      make((el) => el.setAttribute('contenteditable', 'true')),
      make((el) => (el.style.backgroundColor = 'rgb(1, 2, 3)')),
      make((el) => (el.style.backgroundImage = 'linear-gradient(red, blue)')),
      make((el) => (el.style.borderWidth = '0px 0px 0px 1px')),
      make((el) => (el.style.borderWidth = '0.5px')),
      make((el) => (el.style.boxShadow = '0 1px 2px black')),
    ]
    for (const el of drawn) expect(layoutOnly(el, style), el.outerHTML).toBe(false)
    expect(layoutOnly(make((el) => (el.innerHTML = '  \n ')), style)).toBe(true)
    expect(layoutOnly(make((el) => (el.style.borderWidth = '0px 0px')), style)).toBe(true)
    const p = document.createElement('p')
    p.textContent = 'Idle'
    expect(layoutOnly(p, style)).toBe(false)
    expect(layoutOnly(make((el) => (el.style.backgroundColor = 'transparent')), style)).toBe(true)
    expect(layoutOnly(make((el) => (el.style.backgroundColor = 'rgba(9, 9, 9, 0.0)')), style)).toBe(true)
    // An empty computed value (jsdom, old engines) is no background.
    const bare: StyleOf = () => ({ ...PLAIN, backgroundColor: '', backgroundImage: '', boxShadow: '' })
    expect(layoutOnly(document.createElement('div'), bare)).toBe(true)
  })

  it('needs main under the point, with nothing but layout above it', () => {
    const { main, $ } = page()
    const html = document.documentElement
    expect(freeStack([$('gap'), $('grid'), main, document.body, html], main, style)).toBe(true)
    expect(freeStack([$('card'), $('grid'), main], main, style)).toBe(false)
    // The status bar or a sheet on top: outside main.
    expect(freeStack([$('status'), main], main, style)).toBe(false)
    // The sidebar: main isn't there at all.
    expect(freeStack([document.body, html], main, style)).toBe(false)
    expect(freeStack([], main, style)).toBe(false)
    // The duck itself doesn't count.
    expect(freeStack([$('card'), main], main, style, $('card'))).toBe(true)
  })
})

describe('placing the duck', () => {
  it('samples its whole box and margin at most 8 px apart', () => {
    const s = samples()
    expect(s[0]).toBe(-MARGIN)
    expect(s.at(-1)).toBe(DUCK_SIZE + MARGIN - 1)
    expect(s.slice(1).every((d, i) => d - s[i]! <= 8)).toBe(true)
  })

  it('rejects a box when any point of it touches content', () => {
    const { main, $ } = page()
    // A card at x 300-400: a box whose right margin reaches it is taken.
    const hit: HitTest = (x) => (x >= 300 && x < 400 ? [$('card'), main] : [$('gap'), main])
    expect(boxFree({ x: 200, y: 100 }, main, hit, style)).toBe(true)
    expect(boxFree({ x: 300 - DUCK_SIZE - MARGIN + 1, y: 100 }, main, hit, style)).toBe(false)
    expect(boxFree({ x: 300 - DUCK_SIZE - MARGIN, y: 100 }, main, hit, style)).toBe(true)
  })

  it('finds an empty spot inside the visible part of main', () => {
    const { main, $ } = page()
    // Content everywhere but the bottom-right corner (x ≥ 700, y ≥ 500).
    const hit: HitTest = (x, y) => (x >= 700 && y >= 500 ? [$('gap'), main] : [$('card'), main])
    const rolls = [0, 0, 0.95, 0.95]
    let i = 0
    const spot = findSpot(main, { random: () => rolls[i++ % rolls.length]!, hit, style, viewport: { width: 1000, height: 600 } })
    expect(spot).not.toBeNull()
    expect(spot!.x).toBeGreaterThanOrEqual(700 + MARGIN)
    expect(spot!.y).toBeGreaterThanOrEqual(500 + MARGIN)
    // Kept inside the viewport (600 px high), not main's 650.
    expect(spot!.y + DUCK_SIZE + MARGIN).toBeLessThanOrEqual(600)
    expect(spot!.x + DUCK_SIZE + MARGIN).toBeLessThanOrEqual(900)
  })

  it('gives up after a few misses, and when main is too small', () => {
    const { main, $ } = page()
    let calls = 0
    const full: HitTest = () => {
      calls++
      return [$('card'), main]
    }
    expect(findSpot(main, { random: Math.random, hit: full, style, viewport: { width: 1000, height: 800 }, tries: 3 })).toBeNull()
    // One hit per miss (the first point rejects the box): the three random
    // tries, then every spot of the scan over the 736 × 536 px area (48 px box).
    const grid = (Math.floor(736 / SCAN) + 1) * (Math.floor(536 / SCAN) + 1)
    expect(calls).toBe(3 + grid)
    main.getBoundingClientRect = () => ({ left: 0, top: 0, right: 50, bottom: 50, width: 50, height: 50 }) as DOMRect
    expect(findSpot(main, { random: Math.random, hit: full, style, viewport: { width: 1000, height: 800 } })).toBeNull()
  })

  it('scans for a small gap that random tries miss (a phone dashboard, #366)', () => {
    const { main, $ } = page()
    // One gap just big enough for the box and its margin, at x 500-564,
    // y 306-370; content everywhere else.
    const gap = (x: number, y: number) => x >= 500 && x < 500 + DUCK_SIZE + 2 * MARGIN && y >= 306 && y < 306 + DUCK_SIZE + 2 * MARGIN
    const hit: HitTest = (x, y) => (gap(x, y) ? [$('gap'), main] : [$('card'), main])
    // Random tries always land top left, in content.
    const spot = findSpot(main, { random: () => 0, hit, style, viewport: { width: 1000, height: 800 } })
    expect(spot).not.toBeNull()
    expect(boxFree(spot!, main, hit, style)).toBe(true)
    // The gap is only free at its exact corner, and the scan lands on it.
    expect(spot).toEqual({ x: 508, y: 314 })
  })

  it('grows with the viewport: 48 px on a phone, up to 68 px on a desktop (#369)', () => {
    expect(duckSize(393)).toBe(48)
    expect(duckSize(412)).toBe(48)
    expect(duckSize(1280)).toBe(64)
    expect(duckSize(1920)).toBe(DUCK_MAX)
    expect(duckSize(3840)).toBe(68)
    // A larger root font size grows it too, within the same cap.
    expect(duckSize(1024, 20)).toBe(66)
    expect(duckSize(320, 24)).toBe(56)
  })

  it('checks and keeps clear of content with the size of this visit', () => {
    const { main, $ } = page()
    const size = 68
    expect(samples(size).at(-1)).toBe(size + MARGIN - 1)
    // A card at x 300-400: the larger box needs more room to its left.
    const hit: HitTest = (x) => (x >= 300 && x < 400 ? [$('card'), main] : [$('gap'), main])
    expect(boxFree({ x: 300 - DUCK_SIZE - MARGIN, y: 100 }, main, hit, style)).toBe(true)
    expect(boxFree({ x: 300 - DUCK_SIZE - MARGIN, y: 100 }, main, hit, style, null, size)).toBe(false)
    expect(boxFree({ x: 300 - size - MARGIN, y: 100 }, main, hit, style, null, size)).toBe(true)
    // In the bottom-right gap the whole larger box fits inside the viewport.
    const corner: HitTest = (x, y) => (x >= 700 && y >= 450 ? [$('gap'), main] : [$('card'), main])
    const spot = findSpot(main, { random: () => 0.99, hit: corner, style, size, viewport: { width: 1000, height: 600 } })
    expect(spot).not.toBeNull()
    expect(spot!.y + size + MARGIN).toBeLessThanOrEqual(600)
    expect(spot!.x + size + MARGIN).toBeLessThanOrEqual(900)
    expect(boxFree(spot!, main, corner, style, null, size)).toBe(true)
  })
})
