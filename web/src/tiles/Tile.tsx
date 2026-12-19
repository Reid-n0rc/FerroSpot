import type { ReactNode } from 'react'
import Icon from '../icons.tsx'
import Skeleton from './Skeleton.tsx'

/** A collapsible tile's state (dashboard/collapse.ts). */
export interface TileCollapse {
  collapsed: boolean
  toggle: () => void
}

export interface TileProps {
  /** Prefix for the heading id (`<id>-heading`); unique on the page. */
  id: string
  title: string
  /** Extra classes for layout, e.g. `wide`. */
  className?: string
  /** Next to the title, e.g. a StatusChip summary. Hidden while folded. */
  actions?: ReactNode
  footer?: ReactNode
  /** Show a skeleton instead of the body and mark the tile busy. */
  loading?: boolean
  /** Skeleton line count while loading. */
  skeletonLines?: number
  testId?: string
  /** Highlighted as needing a look (`data-degraded`). */
  degraded?: boolean
  /** Makes the tile foldable to its header row (#260). */
  collapse?: TileCollapse
  /** What the header shows while folded: small pills (tiles/Pill.tsx). */
  summary?: ReactNode
  children?: ReactNode
}

/** A dashboard card: a titled region with a header, body and optional footer.
 * Wrap it in a <TileBoundary> so a fault in one tile leaves the others up.
 * With `collapse`, a chevron in the header folds it to that one row, where
 * `summary` takes the place of `actions`; the body stays mounted (inert) so
 * the fold can animate and the card keeps its state. */
export default function Tile({
  id,
  title,
  className,
  actions,
  footer,
  loading = false,
  skeletonLines,
  testId,
  degraded,
  collapse,
  summary,
  children,
}: TileProps) {
  const heading = `${id}-heading`
  const body = `${id}-body`
  const folded = collapse?.collapsed ?? false
  const content = (
    <>
      {loading ? <Skeleton lines={skeletonLines} /> : children}
      {footer && <div className="tile-footer">{footer}</div>}
    </>
  )
  return (
    <section
      aria-labelledby={heading}
      aria-busy={loading || undefined}
      className={className ? `card tile ${className}` : 'card tile'}
      data-testid={testId}
      data-degraded={degraded || undefined}
      data-collapsible={collapse ? true : undefined}
      data-collapsed={folded || undefined}
    >
      <div className="tile-header">
        <h2 id={heading}>{title}</h2>
        {folded ? (
          summary && (
            // Pointer users can tap the pills to open the card; the chevron
            // is the keyboard's (and screen reader's) way, so this adds no stop.
            <div className="tile-summary" data-testid={`${id}-pills`} onClick={collapse?.toggle}>
              {summary}
            </div>
          )
        ) : (
          actions
        )}
        {collapse && (
          <button
            type="button"
            className="icon-button tile-toggle"
            aria-expanded={!folded}
            aria-controls={body}
            aria-label={`${title} details`}
            title={folded ? `Show ${title}` : `Fold ${title}`}
            onClick={collapse.toggle}
            data-testid={`${id}-toggle`}
          >
            <Icon name="down" />
          </button>
        )}
      </div>
      {collapse ? (
        <div className="tile-body" id={body} inert={folded}>
          <div className="tile-body-inner">{content}</div>
        </div>
      ) : (
        content
      )}
    </section>
  )
}
