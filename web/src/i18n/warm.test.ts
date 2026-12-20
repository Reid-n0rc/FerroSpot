import { afterEach, describe, expect, it, vi } from 'vitest'
import { clock, fixed, list } from '../format.ts'
import { t } from './index.ts'
import { setLocale } from './locale.ts'
import { warmFormatters } from './warm.ts'

afterEach(() => {
  setLocale('en')
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('warmFormatters', () => {
  it('makes each formatter in a task of its own, then none at first use', () => {
    setLocale('en-GB')
    const tasks: (() => void)[] = []
    warmFormatters((fn) => tasks.push(fn))
    // One task is queued at a time; each queues the next.
    expect(tasks).toHaveLength(1)
    const made = vi.spyOn(Intl, 'NumberFormat')
    const plural = vi.spyOn(Intl, 'PluralRules')
    const dates = vi.spyOn(Intl, 'DateTimeFormat')
    let ran = 0
    while (ran < tasks.length) {
      const before = made.mock.calls.length + plural.mock.calls.length + dates.mock.calls.length
      tasks[ran++]!()
      // At most one new Intl object per task (ListFormat isn't spied on).
      expect(made.mock.calls.length + plural.mock.calls.length + dates.mock.calls.length - before).toBeLessThanOrEqual(1)
    }
    // en-GB and en: number format and plural rules each, then four formatters.
    expect(ran).toBe(8)
    made.mockClear()
    plural.mockClear()
    dates.mockClear()
    // Everything the live feed formats now uses what was made.
    expect(t('live.agoSeconds', { n: 12 })).toBe('12 seconds')
    expect(clock('2026-01-01T12:00:00Z')).toMatch(/\d\d:\d\d:\d\d/)
    expect(fixed(4.25, 1)).toBe('4.3')
    expect(list(['a', 'b'])).toBe('a, b')
    expect(made).not.toHaveBeenCalled()
    expect(plural).not.toHaveBeenCalled()
    expect(dates).not.toHaveBeenCalled()
  })

  it('runs its steps in later tasks by default', () => {
    vi.useFakeTimers()
    const plural = vi.spyOn(Intl, 'PluralRules')
    setLocale('en-AU')
    warmFormatters()
    expect(plural).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(plural).toHaveBeenCalledWith('en-AU', { type: 'cardinal' })
  })
})
