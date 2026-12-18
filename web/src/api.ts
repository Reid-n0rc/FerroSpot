// Typed client for the FerroSpot JSON API (`/api/v1`).

export interface Health {
  status: string
  version: string
}

/** One config mistake: where it is and how to fix it (NFR-11). `path` and
 * `message` are always there; the rest only when known. */
export interface ConfigDiagnostic {
  path: string
  message: string
  kind?: string
  /** 1-based. */
  line?: number
  /** 1-based, in characters. */
  column?: number
  /** The line, secret values masked. Only from `POST /config/validate`. */
  excerpt?: string
  /** One sentence on how to fix it. */
  hint?: string
}

export interface ConfigStatus {
  present: boolean
  valid: boolean
  error?: string
  errors?: ConfigDiagnostic[]
  /** Mistakes left out of `errors` (the server sends at most 20). */
  more?: number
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
