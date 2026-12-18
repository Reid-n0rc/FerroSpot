// main.tsx in a demo build (`vite build --mode demo`): the demo transport is
// installed before the app renders.
import { waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DEMO_MARKER } from './install.ts'

/** Stand-in for the browser EventSource (jsdom has none). */
class StubEventSource {
  addEventListener() {}
  close() {}
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('installs the demo, then renders the app', async () => {
  vi.stubEnv('MODE', 'demo')
  vi.stubGlobal('EventSource', StubEventSource)
  const root = document.createElement('div')
  root.id = 'root'
  document.body.append(root)
  await import('../main.tsx')
  await waitFor(() => expect(root.querySelector('h1')).not.toBeNull())
  expect(document.getElementById(DEMO_MARKER)).not.toBeNull()
  expect(document.title).toMatch(/\(demo\)$/)

  // Prototype routes load the demo prototypes instead of the placeholder.
  window.history.pushState(null, '', '/settings/station')
  window.dispatchEvent(new PopStateEvent('popstate'))
  await waitFor(() => expect(root.textContent).toContain('Prototype'))
  expect(root.querySelector('[data-testid="page-settings-station"]')).toBeNull()
  window.history.replaceState(null, '', '/')
})
