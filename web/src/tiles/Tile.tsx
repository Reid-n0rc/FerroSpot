import type { ReactNode } from 'react'
import Skeleton from './Skeleton.tsx'

export interface TileProps {
  /** Prefix for the heading id (`<id>-heading`); unique on the page. */
  id: string
  title: string
  /** Extra classes for layout, e.g. `wide`. */
  className?: string
  /** Next to the title, e.g. a StatusChip summary. */
  actions?: ReactNode
  footer?: ReactNode
  /** Show a skeleton instead of the body and mark the tile busy. */
  loading?: boolean
  /** Skeleton line count while loading. */
  skeletonLines?: number
  testId?: string
  children?: ReactNode
}

/** A dashboard card: a titled region with a header, body and optional footer.
 * Wrap it in a <TileBoundary> so a fault in one tile leaves the others up. */
export default function Tile({
  id,
  title,
  className,
  actions,
  footer,
  loading = false,
  skeletonLines,
  testId,
  children,
}: TileProps) {
  const heading = `${id}-heading`
  return (
    <section
      aria-labelledby={heading}
      aria-busy={loading || undefined}
      className={className ? `card tile ${className}` : 'card tile'}
      data-testid={testId}
    >
      <div className="tile-header">
        <h2 id={heading}>{title}</h2>
        {actions}
      </div>
      {loading ? <Skeleton lines={skeletonLines} /> : children}
      {footer && <div className="tile-footer">{footer}</div>}
    </section>
  )
}
