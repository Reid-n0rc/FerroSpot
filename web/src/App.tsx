import { useEffect, useRef } from 'react'
import ConnectionBanner from './ConnectionBanner.tsx'
import ErrorBoundary from './ErrorBoundary.tsx'
import Header from './Header.tsx'
import { usePathname } from './location.ts'
import Dashboard from './pages/Dashboard.tsx'
import NotFound from './pages/NotFound.tsx'
import Placeholder from './pages/Placeholder.tsx'
import { documentTitle, matchRoute, type Route } from './routes.ts'

function Page({ route, path }: { route?: Route; path: string }) {
  if (route === undefined) {
    return <NotFound path={path} />
  }
  return route.id === 'dashboard' ? <Dashboard /> : <Placeholder route={route} />
}

/** App shell: skip link, the lost-contact banner, site header (except on
 * kiosk pages) and the page. */
export default function App() {
  const path = usePathname()
  const route = matchRoute(path)
  const main = useRef<HTMLElement>(null)
  const firstRender = useRef(true)

  useEffect(() => {
    document.title = documentTitle(route)
  }, [route])

  // After in-app navigation, move focus to the new page's heading so screen
  // readers announce it and Tab starts from the page, as on a full load.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    main.current?.querySelector<HTMLElement>('h1')?.focus()
  }, [path])

  return (
    <>
      {!route?.kiosk && (
        <a className="skip-link" href="#main">
          Skip to content
        </a>
      )}
      <ConnectionBanner />
      {!route?.kiosk && <Header current={route} />}
      <main id="main" ref={main} tabIndex={-1} data-kiosk={route?.kiosk || undefined}>
        <ErrorBoundary resetKey={path}>
          <Page route={route} path={path} />
        </ErrorBoundary>
      </main>
    </>
  )
}
