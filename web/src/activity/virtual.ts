// Windowing for long lists (#39): only the rows in view, plus a few either
// side, are in the DOM, so a list of hundreds of calls stays cheap on a Pi
// Zero 2 W's client phones. A few lines instead of a virtualisation library
// (bundle budget, decision 22). Every row has the same height. Pure, unit-tested.

/** Rows drawn beyond each edge of the view, so a quick scroll or a Tab
 * into the next row finds it already there. */
export const OVERSCAN = 6

export interface RowWindow {
  /** Indices to draw, ascending: the rows in view and `pin`. */
  indices: number[]
  /** Height of the whole list, in px. */
  height: number
}

/** The rows of a `count`-row list (each `rowHeight` px) to draw when the
 * view starts `top` px below the list's top (negative: the list starts
 * lower down) and is `viewHeight` px tall. `pin` (the focused row) is always
 * drawn, so focus is never lost to a scroll. */
export function rowWindow(
  count: number,
  rowHeight: number,
  top: number,
  viewHeight: number,
  pin?: number,
  overscan = OVERSCAN,
): RowWindow {
  const h = rowHeight > 0 ? rowHeight : 1
  const first = Math.max(0, Math.floor(top / h) - overscan)
  const last = Math.min(count, Math.ceil((top + viewHeight) / h) + overscan)
  const indices: number[] = []
  for (let i = first; i < last; i++) indices.push(i)
  if (pin !== undefined && pin >= 0 && pin < count && (pin < first || pin >= last)) {
    indices.push(pin)
    indices.sort((a, b) => a - b)
  }
  return { indices, height: count * h }
}

/** Where a key moves focus in a `count`-row list from row `from`, or
 * `undefined` for a key the list doesn't handle. `page`: rows per screen. */
export function moveFocus(key: string, from: number, count: number, page: number): number | undefined {
  const step: Record<string, number> = {
    ArrowDown: 1,
    ArrowUp: -1,
    PageDown: Math.max(1, page),
    PageUp: -Math.max(1, page),
    Home: -Infinity,
    End: Infinity,
  }
  if (count === 0 || !Object.hasOwn(step, key)) return undefined
  return Math.min(count - 1, Math.max(0, from + step[key]!))
}
