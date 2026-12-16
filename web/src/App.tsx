import { useEffect, useState } from 'react'
import { getConfigStatus, getHealth, type ConfigStatus, type Health } from './api.ts'

type Load<T> = { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; message: string }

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

function describeConfig(status: ConfigStatus): string {
  if (!status.present) return 'No config file yet'
  if (!status.valid) return `Invalid: ${status.error ?? 'unknown error'}`
  return 'Valid'
}

export default function App() {
  const health = useApi<Health>(getHealth)
  const config = useApi<ConfigStatus>(getConfigStatus)

  return (
    <main>
      <h1>FerroSpot</h1>
      <dl>
        <dt>Backend</dt>
        <dd data-testid="health">
          {health.state === 'loading' && 'Checking…'}
          {health.state === 'ok' && `${health.data.status} (v${health.data.version})`}
          {health.state === 'error' && `Unreachable: ${health.message}`}
        </dd>
        <dt>Configuration</dt>
        <dd data-testid="config">
          {config.state === 'loading' && 'Checking…'}
          {config.state === 'ok' && describeConfig(config.data)}
          {config.state === 'error' && `Unavailable: ${config.message}`}
        </dd>
      </dl>
    </main>
  )
}
