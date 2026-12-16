import { useEffect, useState } from 'react'
import { getConfigStatus, getHealth, type ConfigStatus, type Health } from './api.ts'
import { configStatus, healthStatus, type Load, type Status, type Tone } from './status.ts'

function useApi<T>(fetcher: (signal: AbortSignal) => Promise<T>): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: 'loading' })
  useEffect(() => {
    const ctrl = new AbortController()
    fetcher(ctrl.signal)
      .then((data) => setResult({ state: 'ok', data }))
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) {
          setResult({ state: 'error', message: err instanceof Error ? err.message : String(err) })
        }
      })
    return () => ctrl.abort()
  }, [fetcher])
  return result
}

/** One SVG path per tone, so the status never depends on colour alone. */
const ICON_PATH: Record<Tone, string> = {
  ok: 'M3.5 8.5l3 3 6-7',
  warn: 'M8 3.5v6M8 12.5v.01',
  error: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  pending: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
}

function ToneIcon({ tone }: { tone: Tone }) {
  return (
    <svg className="badge-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d={ICON_PATH[tone]}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function StatusRow({ label, status, testId }: { label: string; status: Status; testId: string }) {
  return (
    <div className="status-row">
      <dt>{label}</dt>
      <dd data-testid={testId} aria-busy={status.tone === 'pending'}>
        <span className="badge" data-tone={status.tone}>
          <ToneIcon tone={status.tone} />
          {status.text}
        </span>
        {status.detail && <span className="detail">{status.detail}</span>}
      </dd>
    </div>
  )
}

export default function App() {
  const health = useApi<Health>(getHealth)
  const config = useApi<ConfigStatus>(getConfigStatus)

  return (
    <main>
      <header>
        <h1>FerroSpot</h1>
        <p className="subtitle">Digital voice hotspot</p>
      </header>
      <section aria-labelledby="status-heading" className="card">
        <h2 id="status-heading">Status</h2>
        <dl className="status-list">
          <StatusRow label="Backend" status={healthStatus(health)} testId="health" />
          <StatusRow label="Configuration" status={configStatus(config)} testId="config" />
        </dl>
      </section>
    </main>
  )
}
