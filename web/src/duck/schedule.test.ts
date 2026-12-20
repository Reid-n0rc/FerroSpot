import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSchedule, HOLD_MS, pick, TIMING, type ScheduleOptions } from './schedule.ts'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function setup(over: Partial<ScheduleOptions> = {}) {
  const log: string[] = []
  let visible = true
  let held = false
  const o: ScheduleOptions = {
    timing: TIMING,
    random: () => 0.5,
    visible: () => visible,
    show: (ms) => {
      log.push(`show ${ms}`)
      return true
    },
    hide: () => log.push('hide'),
    held: () => held,
    ...over,
  }
  const s = createSchedule(o)
  return {
    s,
    log,
    setVisible(v: boolean) {
      visible = v
      s.visibilityChanged()
    },
    hold(v: boolean) {
      held = v
    },
  }
}

describe('duck schedule', () => {
  it('picks within a range', () => {
    expect(pick(() => 0, [5_000, 30_000])).toBe(5_000)
    expect(pick(() => 0.999999, [5_000, 30_000])).toBe(30_000)
  })

  it('waits two minutes, shows 5-30 s, then waits 3-15 min', () => {
    const { s, log } = setup()
    s.start()
    vi.advanceTimersByTime(TIMING.first - 1)
    expect(log).toEqual([])
    vi.advanceTimersByTime(1)
    // random 0.5: halfway through each range.
    expect(log).toEqual(['show 17500'])
    vi.advanceTimersByTime(17_499)
    expect(log).toEqual(['show 17500'])
    vi.advanceTimersByTime(1)
    expect(log).toEqual(['show 17500', 'hide'])
    vi.advanceTimersByTime(540_000 - 1)
    expect(log).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(log).toEqual(['show 17500', 'hide', 'show 17500'])
  })

  it('keeps every visit between 5 and 30 s', () => {
    const shown: number[] = []
    let r = 0
    const { s } = setup({
      random: () => (r = (r + 0.37) % 1),
      show: (ms) => {
        shown.push(ms)
        return true
      },
    })
    s.start()
    vi.advanceTimersByTime(24 * 3_600_000)
    expect(shown.length).toBeGreaterThan(50)
    expect(shown.every((ms) => ms >= 5_000 && ms <= 30_000)).toBe(true)
    expect(new Set(shown).size).toBeGreaterThan(1)
  })

  it('skips a visit when there is no room and tries after the next gap', () => {
    const show = vi.fn(() => false)
    const { s, log } = setup({ show })
    s.start()
    vi.advanceTimersByTime(TIMING.first)
    expect(show).toHaveBeenCalledTimes(1)
    expect(log).toEqual([])
    vi.advanceTimersByTime(540_000)
    expect(show).toHaveBeenCalledTimes(2)
  })

  it('only counts time while the tab is visible, and leaves when it is hidden', () => {
    const { s, log, setVisible } = setup()
    setVisible(false)
    s.start()
    vi.advanceTimersByTime(TIMING.first * 10)
    expect(log).toEqual([])
    setVisible(true)
    vi.advanceTimersByTime(60_000)
    setVisible(false)
    vi.advanceTimersByTime(3_600_000)
    setVisible(true)
    vi.advanceTimersByTime(59_999)
    expect(log).toEqual([])
    vi.advanceTimersByTime(1)
    expect(log).toEqual(['show 17500'])
    setVisible(false)
    expect(log).toEqual(['show 17500', 'hide'])
    setVisible(true)
    vi.advanceTimersByTime(540_000)
    expect(log).toEqual(['show 17500', 'hide', 'show 17500'])
  })

  it('stays while held', () => {
    const { s, log, hold } = setup()
    s.start()
    vi.advanceTimersByTime(TIMING.first)
    hold(true)
    vi.advanceTimersByTime(17_500 + HOLD_MS * 5)
    expect(log).toEqual(['show 17500'])
    hold(false)
    vi.advanceTimersByTime(HOLD_MS)
    expect(log).toEqual(['show 17500', 'hide'])
  })

  it('waits a full gap after leaving early, and ignores a leave while away', () => {
    const { s, log } = setup()
    s.start()
    s.left()
    vi.advanceTimersByTime(TIMING.first)
    s.left()
    vi.advanceTimersByTime(539_999)
    expect(log).toEqual(['show 17500'])
    vi.advanceTimersByTime(1)
    expect(log).toEqual(['show 17500', 'show 17500'])
  })

  it('hides on stop and fires nothing after', () => {
    const { s, log } = setup()
    s.start()
    s.stop()
    vi.advanceTimersByTime(TIMING.first)
    expect(log).toEqual([])
    s.start()
    vi.advanceTimersByTime(TIMING.first)
    s.stop()
    vi.advanceTimersByTime(3_600_000)
    expect(log).toEqual(['show 17500', 'hide'])
  })
})
