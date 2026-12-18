import { Component, useId, type ReactNode } from 'react'
import StatusChip from './StatusChip.tsx'

interface Props {
  /** The tile's title, repeated in the fallback so users know what failed. */
  title: string
  /** Layout classes of the tile, so the fallback keeps its place in the grid. */
  className?: string
  children: ReactNode
}

/** Shown instead of a tile that crashed while rendering. */
function Fallback({ title, className, retry }: Omit<Props, 'children'> & { retry: () => void }) {
  const heading = useId()
  return (
    <section
      aria-labelledby={heading}
      className={className ? `card tile ${className}` : 'card tile'}
      data-testid="tile-error"
    >
      <div className="tile-header">
        <h2 id={heading}>{title}</h2>
        <StatusChip tone="error" text="Not shown" />
      </div>
      <p className="tile-error" role="alert">
        This part of the page hit a problem. The rest still works. Try again, or reload the page
        if it keeps happening.
      </p>
      <button type="button" className="tile-retry" onClick={retry}>
        Try again
      </button>
    </section>
  )
}

/** Error boundary for one tile: a crash replaces that tile only. */
export default class TileBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  retry = () => {
    this.setState({ failed: false })
  }

  render() {
    const { title, className, children } = this.props
    if (this.state.failed) {
      return <Fallback title={title} className={className} retry={this.retry} />
    }
    return children
  }
}
