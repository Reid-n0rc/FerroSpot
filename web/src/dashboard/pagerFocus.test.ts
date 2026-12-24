import { afterEach, describe, expect, it } from 'vitest'
import { focusMark, leaveHandoff, refocus, takeHandoff } from './pagerFocus.ts'

/** A pager with two cards, each with a header button, a scroll region and a link. */
function pager() {
  const root = document.createElement('div')
  root.innerHTML = `
    <div class="pager-page"><div data-card="now"><button>Fold Now</button><div class="tile-body-inner" tabindex="0"><a href="#">Open</a></div></div></div>
    <div class="pager-page" inert><div data-card="radio"><button>Fold Radio</button><a href="#">Details</a></div></div>
    <p><button>Elsewhere</button></p>`
  document.body.append(root)
  const get = (name: string) => [...root.querySelectorAll<HTMLElement>('button, a')].find((e) => e.textContent === name)!
  return { root, get }
}

afterEach(() => {
  document.body.replaceChildren()
  takeHandoff()
})

describe('focusMark and refocus (#713)', () => {
  it('marks the focused control by its card and its place, past a scroll region', () => {
    const { root, get } = pager()
    expect(focusMark(root)).toBeNull()
    get('Open').focus()
    expect(focusMark(root)).toEqual({ card: 'now', index: 1 })
    get('Elsewhere').focus()
    expect(focusMark(root)).toBeNull()
    expect(focusMark(null)).toBeNull()
  })

  it('puts a lost focus back, on the first control when the one marked is gone', () => {
    const { root, get } = pager()
    get('Open').focus()
    const mark = focusMark(root)!
    get('Open').remove()
    expect(document.activeElement).toBe(document.body)
    refocus(root, mark)
    expect(document.activeElement).toBe(get('Fold Now'))
    get('Fold Now').blur()
    refocus(root, { card: 'radio', index: 1 })
    expect(document.activeElement).toBe(get('Details'))
  })

  it('leaves a focus that moved on, and a card that is gone', () => {
    const { root, get } = pager()
    get('Elsewhere').focus()
    refocus(root, { card: 'now', index: 0 })
    expect(document.activeElement).toBe(get('Elsewhere'))
    get('Elsewhere').blur()
    refocus(root, { card: 'modes', index: 0 })
    expect(document.activeElement).toBe(document.body)
    refocus(null, { card: 'now', index: 0 })
    expect(document.activeElement).toBe(document.body)
  })

  it('takes the focus back from a page gone inert', () => {
    const { root, get } = pager()
    get('Fold Radio').focus()
    refocus(root, { card: 'now', index: 0 })
    expect(document.activeElement).toBe(get('Fold Now'))
  })
})

describe('the handoff to the next pager', () => {
  it('is taken once', () => {
    expect(takeHandoff()).toBeNull()
    leaveHandoff({ card: 'radio', focus: null })
    expect(takeHandoff()).toEqual({ card: 'radio', focus: null })
    expect(takeHandoff()).toBeNull()
  })
})
