import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './tokens.css'
import './shell.css'
import './index.css'
import './tiles/tiles.css'
// Last, so its system colours win in forced-colours mode (#311).
import './forced-colors.css'
import App from './App.tsx'
import AuthGate from './auth/AuthGate.tsx'
import ErrorBoundary from './ErrorBoundary.tsx'
import { startLocale } from './i18n/language.ts'
import LocaleRoot from './i18n/LocaleRoot.tsx'
import { warmFormatters } from './i18n/warm.ts'

async function start() {
  // English (or the browser's English region) for the first render; another
  // language loads after it (LocaleRoot); sets <html lang dir> (docs/i18n.md).
  startLocale()
  // Its Intl formatters, each in a task of its own while the page waits for
  // its data, not all in the first render with calls (i18n/warm.ts).
  warmFormatters()
  // Public demo (decision 21): fake the API in the browser. `MODE` is a
  // build-time constant, so normal builds drop this branch and its chunk.
  if (import.meta.env.MODE === 'demo') {
    const { installDemo } = await import('./demo/install.ts')
    installDemo()
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <LocaleRoot>
        {(locale) => (
          // Last resort if the shell itself fails; pages have their own (App.tsx).
          <ErrorBoundary>
            {/* Signed in first (#10): the app, its feed and its requests start after. */}
            <AuthGate>
              {/* Drawn again in a new language (LocaleRoot). */}
              <App key={locale} />
            </AuthGate>
          </ErrorBoundary>
        )}
      </LocaleRoot>
    </StrictMode>,
  )
}

void start()
