/// <reference types="node" />
// App shell: routing, not-found page, landmarks, keyboard-reachable nav,
// focus on navigation, header indicator and theme toggle.
import { readFileSync } from 'node:fs'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import Header from './Header.tsx'
import Link from './Link.tsx'
import { navigate, usePathname } from './location.ts'
import { NAV_ROUTES, ROUTES } from './routes.ts'
import { setServiceActivity } from './serviceActivity.ts'
import { THEME_KEY } from './theme.ts'

/** The dashboard opens an EventSource and fetches; keep both inert here. */
class InertEventSource {
  addEventListener() {}
  close() {}
}

function go(path: string) {
  window.history.replaceState(null, '', path)
}

beforeEach(() => {
  vi.stubGlobal('EventSource', InertEventSource)
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  )
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  go('/')
  act(() => setServiceActivity({ state: 'idle' }))
  document.documentElement.removeAttribute('data-theme')
})

describe('routing', () => {
  it.each(ROUTES.filter((r) => r.id !== 'dashboard'))(
    'renders $path with its heading and title',
    (route) => {
      go(route.path)
      render(<App />)
      expect(screen.getByRole('heading', { level: 1, name: route.title })).toBeInTheDocument()
      expect(screen.getByTestId(`page-${route.id}`)).toHaveTextContent(route.summary)
      expect(document.title).toBe(`${route.title} · FerroSpot`)
    },
  )

  it('renders the dashboard at / unchanged', () => {
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Radio' })).toBeInTheDocument()
    expect(screen.getByTestId('system')).toBeInTheDocument()
    expect(document.title).toBe('FerroSpot')
  })

  it('accepts a trailing slash', () => {
    go('/config/')
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'Configuration' })).toBeInTheDocument()
  })

  it('shows a not-found page for unknown paths, with the path escaped', () => {
    go('/nope/%3Cb%3Ex%3C/b%3E')
    render(<App />)
    const page = screen.getByTestId('page-not-found')
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument()
    expect(within(page).getByText('/nope/%3Cb%3Ex%3C/b%3E')).toBeInTheDocument()
    expect(page.querySelector('b')).toBeNull()
    expect(within(page).getByRole('link', { name: 'Go to the dashboard' })).toHaveAttribute(
      'href',
      '/',
    )
    expect(document.title).toBe('Page not found · FerroSpot')
    // Unknown pages keep the header so the user can find their way.
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
  })

  it('follows back and forward (popstate)', () => {
    render(<App />)
    act(() => navigate('/links'))
    expect(screen.getByRole('heading', { level: 1, name: 'Links' })).toBeInTheDocument()
    act(() => {
      go('/system')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByRole('heading', { level: 1, name: 'System' })).toBeInTheDocument()
  })
})

describe('landmarks and keyboard', () => {
  it('has banner, main navigation and main on every non-kiosk page', () => {
    for (const r of NAV_ROUTES) {
      go(r.path)
      const { unmount } = render(<App />)
      expect(screen.getByRole('banner')).toBeInTheDocument()
      expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
      expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
      unmount()
    }
  })

  it('shows the kiosk view without header or nav, with a way back', () => {
    go('/simple')
    render(<App />)
    expect(screen.queryByRole('banner')).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByText('Skip to content')).toBeNull()
    expect(screen.getByRole('main')).toHaveAttribute('data-kiosk', 'true')
    expect(screen.getByRole('link', { name: 'Back to the dashboard' })).toHaveAttribute('href', '/')
  })

  it('starts with a skip link to the main content', () => {
    go('/activity')
    render(<App />)
    const links = screen.getAllByRole('link')
    expect(links[0]).toHaveTextContent('Skip to content')
    expect(links[0]).toHaveAttribute('href', '#main')
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1')
  })

  it('makes every nav item a focusable link in order, marking the current page', () => {
    go('/config')
    render(<App />)
    const nav = screen.getByRole('navigation', { name: 'Main' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual(NAV_ROUTES.map((r) => r.path))
    for (const a of links) {
      expect(a).not.toHaveAttribute('tabindex')
      a.focus()
      expect(a).toHaveFocus()
    }
    expect(within(nav).getByRole('link', { name: 'Config' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(links.filter((a) => a.hasAttribute('aria-current'))).toHaveLength(1)
  })

  // Enter on a focused link fires the same click event.
  it('navigates on a nav click and focuses the new heading', () => {
    render(<App />)
    const nav = screen.getByRole('navigation', { name: 'Main' })
    fireEvent.click(within(nav).getByRole('link', { name: 'Activity' }))
    expect(window.location.pathname).toBe('/activity')
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0)
    expect(screen.getByRole('heading', { level: 1, name: 'Activity' })).toHaveFocus()
    expect(within(nav).getByRole('link', { name: 'Activity' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    fireEvent.click(screen.getByRole('link', { name: /FerroSpot/ }))
    expect(window.location.pathname).toBe('/')
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toHaveFocus()
  })

  it('does not move focus on the first render', () => {
    go('/links')
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'Links' })).not.toHaveFocus()
  })
})

describe('Link and navigate', () => {
  function Where() {
    return <p data-testid="where">{usePathname()}</p>
  }

  it('leaves modified clicks and other targets to the browser', () => {
    const onClick = vi.fn()
    render(
      <>
        <Link to="/links" onClick={onClick}>
          plain
        </Link>
        <Link to="/system" target="_blank">
          new tab
        </Link>
        <Where />
      </>,
    )
    for (const mod of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, [mod]: true })
      screen.getByText('plain').dispatchEvent(ev)
      expect(ev.defaultPrevented, mod).toBe(false)
    }
    expect(onClick).toHaveBeenCalledTimes(4)
    const blank = new MouseEvent('click', { bubbles: true, cancelable: true })
    screen.getByText('new tab').dispatchEvent(blank)
    expect(blank.defaultPrevented).toBe(false)
    expect(screen.getByTestId('where')).toHaveTextContent('/')

    act(() => {
      fireEvent.click(screen.getByText('plain'))
    })
    expect(onClick).toHaveBeenCalledTimes(5)
    expect(screen.getByTestId('where')).toHaveTextContent('/links')
  })

  it('does nothing when asked to go to the current page', () => {
    go('/links')
    const push = vi.spyOn(window.history, 'pushState')
    navigate('/links')
    expect(push).not.toHaveBeenCalled()
    expect(window.scrollTo).not.toHaveBeenCalled()
    navigate('/system')
    expect(push).toHaveBeenCalledWith(null, '', '/system')
  })
})

describe('header', () => {
  it('shows the station callsign when known', () => {
    const { rerender } = render(<Header />)
    expect(screen.queryByTestId('station-callsign')).toBeNull()
    rerender(<Header callsign="N0CALL" />)
    expect(screen.getByTestId('station-callsign')).toHaveTextContent('N0CALL')
    expect(screen.getByRole('link', { name: /FerroSpot N0CALL/ })).toHaveAttribute('href', '/')
  })

  it('shows applying / restarting in a status region on every page', () => {
    go('/profiles')
    render(<App />)
    const slot = screen.getByRole('status')
    expect(slot).toBeEmptyDOMElement()
    act(() => setServiceActivity({ state: 'applying' }))
    expect(slot).toHaveTextContent('Applying configuration')
    act(() => setServiceActivity({ state: 'restarting', services: ['mmdvm-host', 'ysf-gateway'] }))
    expect(slot).toHaveTextContent('Restarting services')
    expect(slot).toHaveTextContent('mmdvm-host, ysf-gateway')
    act(() => setServiceActivity({ state: 'idle' }))
    expect(slot).toBeEmptyDOMElement()
  })
})

describe('theme toggle', () => {
  it('starts from the system theme and cycles light → dark → system, persisting it', () => {
    render(<Header />)
    const root = document.documentElement
    const toggle = screen.getByRole('button', { name: 'Theme: System' })
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(toggle).toHaveAttribute('title', 'Switch to light theme')

    fireEvent.click(toggle)
    expect(toggle).toHaveTextContent('Theme: Light')
    expect(root.dataset.theme).toBe('light')
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light')

    fireEvent.click(toggle)
    expect(toggle).toHaveTextContent('Theme: Dark')
    expect(root.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark')

    fireEvent.click(toggle)
    expect(toggle).toHaveTextContent('Theme: System')
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull()
  })

  it('restores a saved choice on load', () => {
    window.localStorage.setItem(THEME_KEY, 'dark')
    render(<Header />)
    expect(screen.getByRole('button', { name: 'Theme: Dark' })).toBeInTheDocument()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('follows a change made in another tab, and ignores other keys', () => {
    render(<Header />)
    const toggle = screen.getByTestId('theme-toggle')
    act(() => {
      window.localStorage.setItem(THEME_KEY, 'light')
      window.dispatchEvent(new StorageEvent('storage', { key: 'other' }))
    })
    expect(toggle).toHaveTextContent('Theme: System')
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY })))
    expect(toggle).toHaveTextContent('Theme: Light')
    act(() => {
      window.localStorage.clear()
      window.dispatchEvent(new StorageEvent('storage', { key: null }))
    })
    expect(toggle).toHaveTextContent('Theme: System')
  })

  it('still switches when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'QuotaExceededError')
    })
    render(<Header />)
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement.dataset.theme).toBe('light')
  })
})

describe('shell.css (phone first)', () => {
  // Vitest stubs CSS imports, so read the file (tests run from web/).
  const css = readFileSync('src/shell.css', 'utf8')

  it('gives nav links and the theme toggle 44 px touch targets by default', () => {
    expect(css).toMatch(/\n\.site-nav a \{[^}]*min-height: 2\.75rem;/)
    expect(css).toMatch(/\n\.theme-toggle \{[^}]*min-height: 2\.75rem;/)
    // Only a fine pointer on a wide screen gets smaller targets.
    expect(css).toMatch(/@media \(min-width: 48rem\) and \(pointer: fine\)/)
  })

  it('lays the nav out for 360 px first and widens with min-width queries only', () => {
    expect(css).toMatch(/\n\.site-nav ul \{[^}]*grid-template-columns: repeat\(3, 1fr\);/)
    expect(css).not.toMatch(/@media[^{]*max-width/)
  })
})
