// The status bar's fold by measurement (#324, docs/ux.md "Status bar"): the
// widths of the pills depend on live data (a long host name, two DMR networks
// with talkgroups on both slots, a long YSF room), so a fixed fold per device
// class can't promise a bar that fits. When the bar's contents are wider than
// the bar, its pills fold into the `+N` of the health pill one at a time, the
// last first, before Search or Sign in are pushed out.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** True when `bar`'s contents end past its edge. */
export const overflows = (bar: HTMLElement): boolean => bar.scrollWidth > bar.clientWidth

/** Shows every pill `foldToFit` folded again. */
function unfold(bar: HTMLElement) {
  for (const p of bar.querySelectorAll('[data-fold]')) p.removeAttribute('data-fold')
  bar.removeAttribute('data-folded')
}

/** Folds `bar`'s pills (`selectors`, the first to fold first) until it fits:
 * each folded pill gets `data-fold`, and the bar `data-folded` while any is
 * (the full bar shows its health pill then, so that is measured too).
 * Returns how many folded. Only attributes change: no render, so a page
 * that just loaded pays for no more than the bar's own relayout. */
export function foldToFit(bar: HTMLElement, selectors: readonly string[]): number {
  unfold(bar)
  const pills = selectors.map((s) => bar.querySelector(s)).filter((p): p is Element => !!p)
  if (!overflows(bar)) return 0
  bar.setAttribute('data-folded', '')
  let n = 0
  while (n < pills.length && overflows(bar)) pills[n++]!.setAttribute('data-fold', '')
  if (n === 0) bar.removeAttribute('data-folded')
  return n
}

/** How many of the pills `selectors` names (the first to fold first) are
 * folded so that `ref`'s bar fits; `key` names the contents their widths
 * depend on (pill texts, on air or not).
 *
 * Measured in an animation frame, before it is painted, by `foldToFit`:
 * the fold itself is attributes on the pills, so an overflowing bar is never
 * painted and nothing renders inside the frame; the count for `+N` follows
 * in a render of its own. Not in React's commit: reading the layout there
 * would pull the layout of a page that just loaded into React's task, the
 * longest of the first load (#267). It measures when the contents change,
 * and when the bar or anything in it changes size (a wider window, the
 * sidebar, a web font, the Live pill's words, Sign in showing up); a fold
 * that ends where it was reports no new size, so it settles. Never with
 * nothing to fold (phones). */
export function useOverflowFold(ref: RefObject<HTMLElement | null>, selectors: readonly string[], key: string): number {
  const [n, setN] = useState(0)
  const frame = useRef(0)
  const measure = useRef(() => {})
  const which = selectors.join('\n')

  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar) return
    if (!which) {
      // Nothing to fold on this bar (a phone): nothing to measure either,
      // and the count is none (the return value is capped by the list).
      unfold(bar)
      return
    }
    const list = which.split('\n')
    measure.current = () => {
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => setN(foldToFit(bar, list)))
    }
    measure.current()
  }, [ref, key, which])

  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar || !which || typeof ResizeObserver !== 'function') return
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
  }, [ref, which])

  return Math.min(n, selectors.length)
}
