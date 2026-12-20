// The keyboard walk's bookkeeping (a11y.e2e.ts). Pure, unit tested in
// tab.test.ts.

/** Whether a Tab from tagged element `from` to `to` went past `x`. Ids
 * count up in document order, which is the Tab order here (no positive
 * tabindex); past the last stop Tab goes round to the first. `from` is -1
 * before the first Tab. Focus that stayed put went past nothing. */
export function wentPast(from: number, to: number, x: number): boolean {
  if (to === from) return false
  return to > from ? x > from && x < to : x > from || x < to
}
