// The Networks card's Change reflector button (#241).
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetAuth } from '../auth/session.ts'
import ChangeReflector from './ChangeReflector.tsx'
import LazyLinkControl from './LazyLinkControl.tsx'

vi.mock('../connection.ts', () => ({
  feedSlice: (...keys: string[]) => keys,
  useFeedSlice: () => ({ stream: 'open', snapshot: { last_heard: [] } }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  resetAuth()
})

describe('Change reflector', () => {
  it('opens the YSF link control in a sheet for someone signed in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ providers: [] }), { status: 200 })))
    resetAuth({ status: 'signed-in', user: { username: 'a', role: 'admin' }, csrf: 't' })
    render(<ChangeReflector ysfOn />)
    fireEvent.click(screen.getByRole('button', { name: 'Change reflector' }))
    expect(screen.getByRole('dialog', { name: 'Change the YSF reflector' })).toBeInTheDocument()
    expect(await screen.findByText('Checking what this hotspot can change…')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is not there for a viewer or with YSF off', () => {
    resetAuth({ status: 'viewer' })
    const { container, rerender } = render(<ChangeReflector ysfOn />)
    expect(container).toBeEmptyDOMElement()
    resetAuth({ status: 'signed-in', user: { username: 'a', role: 'admin' }, csrf: 't' })
    rerender(<ChangeReflector ysfOn={false} />)
    expect(container).toBeEmptyDOMElement()
    resetAuth({ status: 'viewer' })
    rerender(<LazyLinkControl mode="dmr" />)
    expect(container).toBeEmptyDOMElement()
  })
})
