import { Component, useId, type ReactNode } from 'react'
import StatusChip from './StatusChip.tsx'

interface Props {
  /** The tile's title, repeated in the fallback so users know what failed. */
  title: string
  /** Layout classes of the tile, so the fallback keeps its place in the grid. */
  className?: string
  /** The data the tile reads (e.g. the feed snapshot). When it changes, a
   * failed tile tries again on its own. An array is compared element by
   * element, so `[a, b]` built during render does not retry on every render. */
  resetKey?: unknown
  children: ReactNode
}

interface State {
  failed: boolean
  resetKey: unknown
}

/** Same key: identical, or arrays with identical elements. */
function sameKey(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  return (
    Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((v, i) => Object.is(v, b[i]))
  )
}

/** Shown instead of a tile that crashed while rendering. */
function Fallback({
  title,
  className,
  retry,
}: {
  title: string
  className?: string
  retry: () => void
}) {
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

/** Error boundary for one tile: a crash replaces that tile only, until the
 * user tries again or new data arrives (`resetKey`). */
export default class TileBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return sameKey(props.resetKey, state.resetKey)
      ? null
      : { failed: false, resetKey: props.resetKey }
  }

  componentDidCatch(error: Error) {
    // One line for support reports; never shown on the page.
    console.error(`FerroSpot: the ${this.props.title} tile failed to draw: ${error.message}`)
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
