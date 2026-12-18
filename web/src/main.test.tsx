// main.tsx mounts the app inside a last-resort error boundary (#62).
import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./App.tsx', () => ({
  default: () => {
    throw new Error('shell broke')
  },
}))

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('main', () => {
  it('shows the recovery message, not a blank page, if the shell itself fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    document.body.innerHTML = '<div id="root"></div>'
    await import('./main.tsx')
    const alert = await waitFor(() => screen.getByRole('alert'))
    expect(alert).toHaveAccessibleName('This page hit a problem')
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument()
  })
})
