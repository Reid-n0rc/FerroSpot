import { describe, expect, it } from 'vitest'
import { deviceClass, pageScroller } from './deviceClass.ts'

describe('deviceClass', () => {
  it('follows the breakpoints, desktop without matchMedia', () => {
    expect(deviceClass(undefined)).toBe('desktop')
    expect(deviceClass(() => false)).toBe('phone')
    expect(deviceClass((q) => q.includes('600'))).toBe('tablet')
    expect(deviceClass(() => true)).toBe('desktop')
  })
})

describe('pageScroller (decision 74)', () => {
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
