import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { clearQueries } from './query.ts'

afterEach(() => {
  cleanup()
  // The REST cache outlives a page (query.ts): start each test without it.
  clearQueries()
})

// jsdom has no layout, so `checkVisibility` (dialog.ts: what Tab can reach)
// is missing: answer it from the styles jsdom does compute, as a browser
// would for `display: none` and a closed <details> (node-only suites skip it).
function shown(start: Element): boolean {
  for (let el: Element | null = start; el; el = el.parentElement) {
    if (getComputedStyle(el).display === 'none') return false
    const details: Element | null = el.parentElement
    if (details instanceof HTMLDetailsElement && !details.open && el !== details.querySelector(':scope > summary')) {
      return false
    }
  }
  return true
}
if (typeof Element !== 'undefined' && typeof Element.prototype.checkVisibility !== 'function') {
  Element.prototype.checkVisibility = function (this: Element) {
    return shown(this)
  }
}
