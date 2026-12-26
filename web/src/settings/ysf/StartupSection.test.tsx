// The YSF section's lazy picker (#671): drawn straight away once its preloaded
// chunk is in, since suspending holds the page's largest paint back (React's
// fallback throttle); the placeholder only while the chunk is still on its way.
import { render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SectionProps } from '../Fields.tsx'
import type { Key } from '../pages.ts'
import type { Editor } from '../store.ts'

const LOADING = 'Loading the reflector list…'
let mounts = 0

/** A stand-in picker that counts its mounts. */
function FakePicker({ section }: SectionProps) {
  const [n] = useState(() => ++mounts)
  return <p>{`picker ${section.title ?? ''} mount ${n}`}</p>
}

const props = (title: Key = 'settings.networks.ysfTitle'): SectionProps => ({
  section: { title, fields: [] },
  editor: {} as Editor,
  errors: new Map(),
})

/** StartupSection and its chunk with their own module state, the picker mocked. */
async function section(picker: () => object = () => ({ default: FakePicker })) {
  vi.resetModules()
  vi.doMock('./StartupPicker.tsx', picker)
  return { ...(await import('./StartupSection.tsx')), ...(await import('./pickerChunk.ts')) }
}

beforeEach(() => {
  mounts = 0
})

afterEach(() => {
  vi.doUnmock('./StartupPicker.tsx')
  vi.restoreAllMocks()
})

describe('StartupSection', () => {
  it('shows the placeholder while the chunk is not in yet, then the picker', async () => {
    const { default: StartupSection } = await section()
    render(<StartupSection {...props()} />)
    expect(screen.getByRole('heading', { name: 'YSF reflector' })).toBeInTheDocument()
    expect(screen.getByText(LOADING)).toBeInTheDocument()
    expect(await screen.findByText(/^picker/)).toBeInTheDocument()
    expect(screen.queryByText(LOADING)).not.toBeInTheDocument()
  })

  it('draws a preloaded picker in the first paint, without the placeholder', async () => {
    const { default: StartupSection, preloadStartupPicker } = await section()
    await preloadStartupPicker()
    render(<StartupSection {...props()} />)
    expect(screen.getByText('picker settings.networks.ysfTitle mount 1')).toBeInTheDocument()
    expect(screen.queryByText(LOADING)).not.toBeInTheDocument()
  })

  it('keeps the picker it mounted with when the chunk arrives later', async () => {
    const { default: StartupSection } = await section()
    const { rerender } = render(<StartupSection {...props()} />)
    await screen.findByText(/^picker/)
    // The chunk is in now; a new render must not swap in another component.
    rerender(<StartupSection {...props('settings.networks.dmrTitle')} />)
    expect(screen.getByText('picker settings.networks.dmrTitle mount 1')).toBeInTheDocument()
    expect(mounts).toBe(1)
  })

  it('a placeholder without a title has no heading', async () => {
    const { default: StartupSection } = await section()
    render(<StartupSection {...props()} section={{ fields: [] }} />)
    expect(screen.getByText(LOADING)).toBeInTheDocument()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(await screen.findByText(/^picker +mount 1$/)).toBeInTheDocument()
  })

  it('a preload that fails settles quietly and leaves the failure to the picker load', async () => {
    const { preloadStartupPicker } = await section(() => {
      throw new Error('chunk gone')
    })
    await expect(preloadStartupPicker()).resolves.toBeUndefined()
  })
})
