// The status bar's fold by measurement (#324, docs/ux.md "Status bar"): the
// widths of the pills depend on live data (a long host name, two DMR networks
// with talkgroups on both slots, a long YSF room), so a fixed fold per device
// class can't promise a bar that fits. When the bar's contents are wider than
// the bar, its pills fold into the `+N` of the health pill one at a time, the
// last first, before Search or Sign in are pushed out.
import { useLayoutEffect, useState, type RefObject } from 'react'

interface Fold {
  /** The contents the count was measured for. */
  key: string
  /** Pills folded so far. */
  n: number
  /** Bumped when a size changes: measure again from none folded. */
  gen: number
}

/** True when `bar`'s contents end past its edge. */
export const overflows = (bar: HTMLElement): boolean => bar.scrollWidth > bar.clientWidth

/** How many of `max` foldable pills to fold so that `ref`'s bar fits.
 * `key` names the contents the widths depend on (pill texts, on air or
 * not, which pills exist): a new key starts again from none folded.
 *
 * Measured in a layout effect, so the bar is never painted overflowing:
 * while it overflows, one more pill folds and React renders again before
 * the frame is painted. It measures only when the key, the count or a size
 * changes, not on every render (the on-air timer re-renders each second),
 * and never with nothing to fold (phones: no forced layout on load, #267).
 * When the bar or anything in it changes size (a wider window, the sidebar,
 * a web font, the Live pill's words, Sign in showing up), it starts over,
 * since room may have grown; a fold that ends where it was reports no new
 * size, so it doesn't run again. */
export function useOverflowFold(ref: RefObject<HTMLElement | null>, max: number, key: string): number {
  const [fold, setFold] = useState<Fold>({ key, n: 0, gen: 0 })
  const n = Math.min(fold.key === key ? fold.n : 0, max)

  useLayoutEffect(() => {
    const bar = ref.current
    if (bar && n < max && overflows(bar)) setFold({ key, n: n + 1, gen: fold.gen })
  }, [ref, key, n, max, fold.gen])

  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar || max === 0 || typeof ResizeObserver !== 'function') return
    const again = () => setFold((f) => ({ key: f.key, n: 0, gen: f.gen + 1 }))
    const widths = new WeakMap<Element, number>()
    const sizes = new ResizeObserver((entries) => {
      let changed = false
      for (const e of entries) {
        const was = widths.get(e.target)
        widths.set(e.target, e.contentRect.width)
        if (was !== undefined && was !== e.contentRect.width) changed = true
      }
      if (changed) again()
    })
    const observe = () => {
      sizes.observe(bar)
      for (const el of bar.children) sizes.observe(el)
    }
    const children = new MutationObserver(() => {
      observe()
      again()
    })
    observe()
    children.observe(bar, { childList: true })
    return () => {
      sizes.disconnect()
      children.disconnect()
    }
  }, [ref, max])

  return n
}
