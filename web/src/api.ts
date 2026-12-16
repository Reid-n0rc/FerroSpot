// Typed client for the FerroSpot JSON API (`/api/v1`).

export interface Health {
  status: string
  version: string
}

export interface ConfigStatus {
  present: boolean
  valid: boolean
  error?: string
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) {
    throw new Error(`${path}: HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

export const getHealth = (signal?: AbortSignal) => getJson<Health>('/api/v1/health', signal)

export const getConfigStatus = (signal?: AbortSignal) =>
  getJson<ConfigStatus>('/api/v1/config/status', signal)
