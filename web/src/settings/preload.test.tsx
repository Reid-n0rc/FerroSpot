// A settings page starts its sections' lazy chunks when it opens, before the
// config arrives (#671): Network logins' YSF picker holds its largest paint.
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuth } from '../auth/session.ts'
import { pageSpec } from './pages.ts'
import Settings from './Settings.tsx'
import { resetEditor } from './store.ts'
import { preloadStartupPicker } from './ysf/pickerChunk.ts'

class InertEventSource {
  addEventListener() {}
  close() {}
}

/** Every section of every page that names a preload. */
const preloading = () =>
  ['station', 'networks'].flatMap((page) =>
    (pageSpec(page)?.sections ?? []).flatMap((s) => ('preload' in s && s.preload ? [{ page, s }] : [])),
  )

/** Spies on Network logins' one preload, standing in for the download. */
function spyPreload() {
  const s = preloading()[0]?.s as { preload: () => Promise<void> }
  return vi.spyOn(s, 'preload').mockResolvedValue(undefined)
}

beforeEach(() => {
  resetEditor()
  vi.stubGlobal('EventSource', InertEventSource)
  resetAuth({ status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' })
  // The config never arrives: the preload must not wait for it.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('settings page preloads', () => {
  it('Network logins names the YSF picker, and Station names none', () => {
    expect(preloading().map(({ page, s }) => [page, s.preload])).toEqual([['networks', preloadStartupPicker]])
  })

  it('opening Network logins starts the picker chunk before the config is in', () => {
    const spy = spyPreload()
    render(<Settings page="networks" />)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('another page does not start it', () => {
    const spy = spyPreload()
    render(<Settings page="station" />)
    render(<Settings />)
    expect(spy).not.toHaveBeenCalled()
  })
})
