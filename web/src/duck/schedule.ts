// When the duck shows (docs/ux.md "Easter eggs"): not before `first` after
// load, then a random `show` time on screen and a random `gap` before the
// next visit. Time only counts while the tab is visible, and a hidden tab
// sends the duck away at once.

/** Shortest and longest, in milliseconds. */
export type Range = readonly [number, number]

export interface Timing {
  /** Before the first visit. */
  first: number
  /** Between two visits. */
  gap: Range
  /** On screen. */
  show: Range
}

export const TIMING: Timing = {
  first: 120_000,
  gap: [180_000, 900_000],
  show: [5_000, 30_000],
}

/** While held (focused or under the pointer), the duck stays this much longer. */
export const HOLD_MS = 1_000

export interface ScheduleOptions {
  timing: Timing
  random: () => number
  /** The tab is visible (Page Visibility). */
  visible: () => boolean
  /** Put the duck on screen for `ms`; false when there is no room this time. */
  show: (ms: number) => boolean
  hide: () => void
  /** Someone is on the duck (focus, hover): don't take it away yet. */
  held: () => boolean
}

export interface Schedule {
  start(): void
  stop(): void
  /** The tab's visibility changed. */
  visibilityChanged(): void
  /** The duck left early (clicked, the page moved under it). */
  left(): void
}

/** A random time in `range`. */
export const pick = (random: () => number, [lo, hi]: Range) => Math.round(lo + random() * (hi - lo))

export function createSchedule(o: ScheduleOptions): Schedule {
  let showing = false
  let remaining = o.timing.first
  let since = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const disarm = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    remaining = Math.max(0, remaining - (Date.now() - since))
  }
  const arm = () => {
    disarm()
    if (!o.visible()) return
    since = Date.now()
    timer = setTimeout(fire, remaining)
  }
  const wait = () => {
    showing = false
    remaining = pick(o.random, o.timing.gap)
  }
  function fire() {
    timer = undefined
    if (showing) {
      if (o.held()) {
        remaining = HOLD_MS
      } else {
        o.hide()
        wait()
      }
    } else {
      const ms = pick(o.random, o.timing.show)
      if (o.show(ms)) {
        showing = true
        remaining = ms
      } else {
        wait()
      }
    }
    arm()
  }

  return {
    start: arm,
    stop() {
      disarm()
      if (showing) o.hide()
      showing = false
    },
    visibilityChanged() {
      if (o.visible()) {
        arm()
        return
      }
      disarm()
      if (showing) {
        o.hide()
        wait()
      }
    },
    left() {
      if (!showing) return
      disarm()
      wait()
      arm()
    },
  }
}
