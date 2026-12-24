import { describe, expect, it } from 'vitest'
import { deviceClass, isShort, pageScroller, SHORT_QUERY, TABLET_QUERY } from './deviceClass.ts'

describe('deviceClass', () => {
  it('follows the breakpoints, desktop without matchMedia', () => {
    expect(deviceClass(undefined)).toBe('desktop')
    expect(deviceClass(() => false)).toBe('phone')
    expect(deviceClass((q) => q.includes('600'))).toBe('tablet')
    expect(deviceClass(() => true)).toBe('desktop')
  })
})

describe('the short class (#713)', () => {
  it('is the pager widths at most 500 px tall', () => {
    expect(SHORT_QUERY).toBe('(max-width: 1023.98px) and (max-height: 500px)')
    // Phrased like the width breakpoints, so the two never overlap at 1024.
    expect(TABLET_QUERY).toBe('(min-width: 600px)')
  })

  it('follows the query, and is never short without matchMedia', () => {
    /** A viewport for `matchMedia`, read from the query's own limits. */
    const at = (w: number, h: number) => (q: string) => {
      const maxW = /max-width: ([\d.]+)px/.exec(q)
      const maxH = /max-height: ([\d.]+)px/.exec(q)
      return (!maxW || w <= Number(maxW[1])) && (!maxH || h <= Number(maxH[1]))
    }
    expect(isShort(undefined)).toBe(false)
    for (const [w, h] of [[844, 390], [800, 480], [740, 360], [320, 256], [915, 412], [1023, 500]]) {
      expect(isShort(at(w!, h!)), `${w}x${h}`).toBe(true)
    }
    for (const [w, h] of [[390, 844], [800, 501], [1024, 600], [1024, 400], [1440, 900]]) {
      expect(isShort(at(w!, h!)), `${w}x${h}`).toBe(false)
    }
  })
})

describe('pageScroller (decision 76)', () => {
  it('is main on a desktop and the document on phones and tablets', () => {
    const main = document.createElement('main')
    const list = document.createElement('ul')
    main.append(list)
    document.body.append(main)
    expect(pageScroller(list, 'desktop')).toBe(main)
    expect(pageScroller(list, 'tablet')).toBeNull()
    expect(pageScroller(list, 'phone')).toBeNull()
    main.remove()
  })
})
