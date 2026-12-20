// Make the Intl formatters before the first render with live data needs them.
// The first Intl.NumberFormat, PluralRules or DateTimeFormat a page builds
// loads its locale data, tens of milliseconds each on a low-end phone. Built
// on demand, they all land in the render that first shows calls, which made
// the dashboard's and Activity's first load one task over the 200 ms budget
// (BUDGETS.load.longTaskMs, web/e2e/budgets.ts). Built here, each is its own
// short task while the page waits for its session and snapshot.
import { formatSteps } from '../format.ts'
import { intlSteps } from './icu.ts'
import { getLocale } from './locale.ts'

/** Runs `fn` in a later task of its own. */
export type Schedule = (fn: () => void) => void

const nextTask: Schedule = (fn) => {
  setTimeout(fn, 0)
}

/** Every step, for the active locale and for `en` (t() formats the English
 * fallback with `en`), one per task. */
export function warmFormatters(schedule: Schedule = nextTask): void {
  const locales = [...new Set([getLocale(), 'en'])]
  const steps = [...locales.flatMap(intlSteps), ...formatSteps()]
  const run = (i: number) => {
    if (i >= steps.length) return
    schedule(() => {
      steps[i]!()
      run(i + 1)
    })
  }
  run(0)
}
