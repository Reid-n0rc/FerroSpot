import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ProblemText, { LOGS_PATH } from './ProblemText.tsx'

describe('ProblemText', () => {
  it('makes the log a link named by its visible words', () => {
    const { container } = render(
      <p>
        <ProblemText text="It failed. Open System → Logs to see why, then try again." />
      </p>,
    )
    const link = screen.getByRole('link', { name: 'System → Logs' })
    expect(link).toHaveAttribute('href', LOGS_PATH)
    expect(container).toHaveTextContent('It failed. Open System → Logs to see why, then try again.')
  })

  it('links every mention, and leaves other text alone', () => {
    render(
      <p>
        <ProblemText text="System → Logs, then System → Logs." />
      </p>,
    )
    expect(screen.getAllByRole('link')).toHaveLength(2)
    const { container } = render(<ProblemText text="Nothing to link." />)
    expect(container.textContent).toBe('Nothing to link.')
    expect(container.querySelector('a')).toBeNull()
  })
})
