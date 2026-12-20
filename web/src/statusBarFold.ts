// The status bar's fold by measurement (#324, docs/ux.md "Status bar"): the
// widths of the pills depend on live data (a long host name, two DMR networks
// with talkgroups on both slots, a long YSF room), so a fixed fold per device
// class can't promise a bar that fits. When the bar's contents are wider than
// the bar, its pills fold into the `+N` of the health pill one at a time, the
// last first, before Search or Sign in are pushed out.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

interface Fold {
  /** The contents the count was measured for. */
  key: string
  /** Pills folded. */
  n: number
}

/** True when `bar`'s contents end past its edge. */
export const overflows = (bar: HTMLElement): boolean => bar.scrollWidth > bar.clientWidth

/** How many of `max` foldable pills to fold so that `ref`'s bar fits.
 * `key` names the contents the widths depend on (pill texts, on air or
 * not, which pills exist): new contents start from none folded.
 *
 * Measured in an animation frame, before it is painted: from none folded,
 * one more pill folds (a synchronous render of the bar alone) while the bar
 * overflows, so an overflowing bar is never painted. Not in React's commit:
 * reading the layout there would pull the layout of a page that just loaded
 * into React's task, the longest of the first load (#267). It measures when
 * the contents change, and when the bar or anything in it changes size (a
 * wider window, the sidebar, a web font, the Live pill's words, Sign in
 * showing up); a fold that ends where it was reports no new size, so it
 * settles. Never with nothing to fold (phones). */
export function useOverflowFold(ref: RefObject<HTMLElement | null>, max: number, key: string): number {
  const [fold, setFold] = useState<Fold>({ key, n: 0 })
  const n = Math.min(fold.key === key ? fold.n : 0, max)
  const latest = useRef({ key, max })
  const frame = useRef(0)
  const measure = useRef(() => {})

  useLayoutEffect(() => {
    latest.current = { key, max }
    const bar = ref.current
    if (!bar || max === 0) return
    const set = (k: number) =>
      flushSync(() =>
        setFold((f) => (f.key === latest.current.key && f.n === k ? f : { key: latest.current.key, n: k })),
      )
    measure.current = () => {
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        let k = 0
        set(0)
        while (k < latest.current.max && overflows(bar)) set(++k)
      })
    }
    measure.current()
  }, [ref, key, max])

  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar || max === 0 || typeof ResizeObserver !== 'function') return
    // Only schedules a measurement: nothing in the bar changes inside the
    // observer's callback, so it never reports in a loop.
    const widths = new WeakMap<Element, number>()
    const sizes = new ResizeObserver((entries) => {
      let changed = false
      for (const e of entries) {
        const was = widths.get(e.target)
        widths.set(e.target, e.contentRect.width)
        if (was !== undefined && was !== e.contentRect.width) changed = true
      }
      if (changed) measure.current()
    })
    const observe = () => {
      sizes.observe(bar)
      for (const el of bar.children) sizes.observe(el)
    }
    const children = new MutationObserver(() => {
      observe()
      measure.current()
    })
    observe()
    children.observe(bar, { childList: true })
    return () => {
      sizes.disconnect()
      children.disconnect()
      cancelAnimationFrame(frame.current)
    }
  }, [ref, max])

  return n
}
