// Pure triage of axe-core findings against the known gaps in gaps.ts, unit
// tested in axe.test.ts; the browser side is in a11y.e2e.ts.
import type { AxeGap } from '../gaps.ts'

/** The parts of an axe-core violation the triage reads. */
export interface Finding {
  id: string
  impact?: string | null
  help: string
  nodes: { target: unknown[] }[]
}

/** The known gap an element's finding belongs to, if any. */
export const knownGap = (gaps: readonly AxeGap[], rule: string, target: string) =>
  gaps.find((g) => g.rule === rule && g.target.test(target))

/**
 * Findings at a failing impact, split into new ones (one line per rule, with
 * every element that isn't a known gap) and the known gaps seen.
 */
export function triage(
  violations: readonly Finding[],
  failImpacts: readonly string[],
  gaps: readonly AxeGap[],
): { fresh: string[]; known: AxeGap[] } {
  const fresh: string[] = []
  const known = new Set<AxeGap>()
  for (const v of violations) {
    if (!failImpacts.includes(v.impact ?? '')) continue
    const targets: string[] = []
    for (const n of v.nodes) {
      const target = n.target.map(String).join(' ')
      const gap = knownGap(gaps, v.id, target)
      if (gap) known.add(gap)
      else targets.push(target)
    }
    if (targets.length > 0) fresh.push(`${v.impact} ${v.id}: ${v.help}\n  ${targets.join('\n  ')}`)
  }
  return { fresh, known: [...known] }
}
