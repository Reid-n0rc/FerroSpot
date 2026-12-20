import { describe, expect, it } from 'vitest'
import { AXE_GAPS, type AxeGap } from '../gaps.ts'
import { knownGap, triage, type Finding } from './axe.ts'

const ROW: AxeGap = { rule: 'label-content-name-mismatch', target: /(^|[ >])\.call-row$/, issue: 1, path: '/' }
const TRACK: AxeGap = { rule: 'scrollable-region-focusable', target: /^\.pager-track$/, issue: 2, path: '/', width: 360 }
const GAPS = [ROW, TRACK]
const FAIL = ['serious', 'critical']

const finding = (id: string, impact: string | null, ...targets: string[]): Finding => ({
  id,
  impact,
  help: `${id} help`,
  nodes: targets.map((t) => ({ target: [t] })),
})

describe('knownGap', () => {
  it('needs both the rule and the element to match', () => {
    expect(knownGap(GAPS, 'label-content-name-mismatch', 'li:nth-child(2) > .call-row')).toBe(ROW)
    expect(knownGap(GAPS, 'label-content-name-mismatch', '.call-row')).toBe(ROW)
    expect(knownGap(GAPS, 'color-contrast', 'li > .call-row')).toBeUndefined()
    expect(knownGap(GAPS, 'label-content-name-mismatch', '.search-button')).toBeUndefined()
    // Only the element itself, not something inside it.
    expect(knownGap(GAPS, 'label-content-name-mismatch', '.call-row > .callsign')).toBeUndefined()
    expect(knownGap(GAPS, 'label-content-name-mismatch', '.not-call-row')).toBeUndefined()
  })
})

describe('triage', () => {
  it('is empty without findings', () => {
    expect(triage([], FAIL, GAPS)).toEqual({ fresh: [], known: [] })
  })

  it('ignores impacts below the fail line', () => {
    expect(triage([finding('region', 'moderate', 'div'), finding('x', null, 'p')], FAIL, GAPS)).toEqual({
      fresh: [],
      known: [],
    })
  })

  it('fails on new findings and lists each element', () => {
    const { fresh, known } = triage([finding('color-contrast', 'serious', '.a', '.b')], FAIL, GAPS)
    expect(fresh).toEqual(['serious color-contrast: color-contrast help\n  .a\n  .b'])
    expect(known).toEqual([])
  })

  it('reports a known gap once and still fails on other elements of the same rule', () => {
    const { fresh, known } = triage(
      [
        finding('label-content-name-mismatch', 'serious', 'li:nth-child(1) > .call-row', '.search-button', 'li:nth-child(2) > .call-row'),
        finding('scrollable-region-focusable', 'critical', '.pager-track'),
      ],
      FAIL,
      GAPS,
    )
    expect(fresh).toEqual(['serious label-content-name-mismatch: label-content-name-mismatch help\n  .search-button'])
    expect(known).toEqual([ROW, TRACK])
  })

  it('passes when every element is a known gap', () => {
    const { fresh, known } = triage([finding('scrollable-region-focusable', 'serious', '.pager-track')], FAIL, GAPS)
    expect(fresh).toEqual([])
    expect(known).toEqual([TRACK])
  })

  it('joins a multi-part target (iframes, shadow DOM) before matching', () => {
    const f: Finding = { id: 'label-content-name-mismatch', impact: 'serious', help: 'h', nodes: [{ target: ['iframe', 'li > .call-row'] }] }
    expect(triage([f], FAIL, GAPS).known).toEqual([ROW])
  })
})

describe('AXE_GAPS', () => {
  it('each has an issue, a page and a rule, and matches its own element', () => {
    for (const g of AXE_GAPS) {
      expect(g.issue).toBeGreaterThan(0)
      expect(g.path.startsWith('/')).toBe(true)
      expect(g.rule).toMatch(/^[a-z-]+$/)
    }
    // #151 (call rows) and #155 (search button) are fixed: their names hold their visible text.
    expect(knownGap(AXE_GAPS, 'label-content-name-mismatch', 'li[data-active="true"] > .call-row')).toBeUndefined()
    // #152 (the pager) is fixed: every page now holds a card's chevron.
    expect(knownGap(AXE_GAPS, 'scrollable-region-focusable', '.pager-track')).toBeUndefined()
    expect(knownGap(AXE_GAPS, 'label-content-name-mismatch', '.search-button')).toBeUndefined()
    // #156 (pending pill labels) is fixed: full-opacity labels pass 4.5:1.
    expect(knownGap(AXE_GAPS, 'color-contrast', 'span[data-testid="sb-link-dmr"] > .pill-label')).toBeUndefined()
    // With no gaps listed, every finding fails.
    expect(knownGap(AXE_GAPS, 'color-contrast', '.palette-hint')).toBeUndefined()
    expect(knownGap(AXE_GAPS, 'label-content-name-mismatch', '.search-button > kbd')).toBeUndefined()
  })
})
