// The speech bubble's text and timing (docs/ux.md "Easter eggs", #372).
import type { Played } from './quack.ts'

/** The bubble is up at least this long, and after a series until this long
 * after its last quack. */
export const BUBBLE_MIN_MS = 1_200
export const SERIES_TAIL_MS = 400

/** How long the bubble stays for what a click played: while the sound plays. */
export const bubbleMs = ({ seconds, count }: Played) =>
  Math.max(BUBBLE_MIN_MS, Math.round(seconds * 1_000) + (count > 1 ? SERIES_TAIL_MS : 0))

const widths = new Map<string, number>()

/** The width of `text` at the bubble's font, in em: measured once per text
 * in an offscreen span (translations differ in length). Without layout
 * (jsdom) about 0.6 em a character. */
export function textEm(text: string): number {
  let em = widths.get(text)
  if (em === undefined) {
    const span = document.createElement('span')
    span.textContent = text
    span.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;white-space:nowrap;font:600 100px/1 var(--font-sans)'
    document.body.append(span)
    em = span.getBoundingClientRect().width / 100 || text.length * 0.6
    span.remove()
    widths.set(text, em)
  }
  return em
}
