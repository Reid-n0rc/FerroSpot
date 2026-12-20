// Catches the duck's own render errors and draws nothing instead (safe.ts).
import { Component, type ReactNode } from 'react'
import { quietly } from './safe.ts'

export default class DuckBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error) {
    quietly(error)
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}
