import { Component, createRef, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  /** A change (the path, say) clears the error, so navigating away recovers. */
  resetKey?: unknown
  /** Reloads the page; replaceable in tests. */
  reload?: () => void
}

interface State {
  failed: boolean
  resetKey: unknown
}

/** Catches a render error below it and shows what happened and what to do,
 * instead of a blank page (#62). Page level: around the routed page (App.tsx)
 * and the whole app (main.tsx). A single card's crash is caught closer, by the
 * tile kit's TileBoundary (#34), with the same wording. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey }
  private heading = createRef<HTMLHeadingElement>()

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // For whoever opens the browser console; never shown on the page.
    console.error('FerroSpot: a page failed to draw', error, info.componentStack)
  }

  componentDidUpdate(_: Props, prev: State) {
    // Move focus to the message so screen readers and keyboards start there.
    if (this.state.failed && !prev.failed) this.heading.current?.focus()
  }

  private retry = () => this.setState({ failed: false })

  private reload = () => (this.props.reload ?? (() => window.location.reload()))()

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <section className="page crash" role="alert" aria-labelledby="crash-title" data-testid="crash">
        <h1 id="crash-title" tabIndex={-1} ref={this.heading}>
          This page hit a problem
        </h1>
        <p>Your hotspot is not affected and keeps running.</p>
        <p>
          Try again, or reload the page if it keeps happening. If it still fails, update FerroSpot.
        </p>
        <div className="crash-actions">
          <button type="button" onClick={this.retry}>
            Try again
          </button>
          <button type="button" onClick={this.reload}>
            Reload page
          </button>
        </div>
      </section>
    )
  }
}
