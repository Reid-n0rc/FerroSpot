import { memo, type ReactNode } from 'react'

export interface StatProps {
  label: string
  /** `undefined` or `null` shows a dash, read out as "No data". */
  value?: ReactNode
  unit?: string
  detail?: string
  testId?: string
}

/** A labelled figure. Put Stats in a <StatGroup> (a description list). */
function Stat({ label, value, unit, detail, testId }: StatProps) {
  const has = value !== undefined && value !== null && value !== ''
  return (
    <div className="stat" data-testid={testId}>
      <dt className="stat-label">{label}</dt>
      <dd className="stat-value">
        {has ? (
          <>
            {value}
            {unit && <span className="stat-unit"> {unit}</span>}
          </>
        ) : (
          <>
            <span aria-hidden="true">—</span>
            <span className="visually-hidden">No data</span>
          </>
        )}
        {detail && <span className="detail">{detail}</span>}
      </dd>
    </div>
  )
}

export default memo(Stat)

/** A row of Stats that wraps on narrow screens. */
export function StatGroup({ children }: { children: ReactNode }) {
  return <dl className="stat-group">{children}</dl>
}
