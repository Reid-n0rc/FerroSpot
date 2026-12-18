// The REST reads the dashboard shows, on the shared query cache (query.ts,
// #35): one request per key however many cards read it, refreshed every
// `REFRESH_MS`, on focus and when contact with the hotspot comes back.
// api.ts decodes every reply before it is cached.
import { getConfigStatus, getHealth, type ConfigStatus, type Health } from './api.ts'
import { fetchQuery, useQuery } from './query.ts'
import type { Load } from './status.ts'

/** How often REST status is re-fetched while the page is visible. */
export const REFRESH_MS = 30_000

export const HEALTH_KEY = 'health'
export const CONFIG_STATUS_KEY = 'config/status'

/** `GET /api/v1/health`. */
export const useHealth = (): Load<Health> => useQuery(HEALTH_KEY, getHealth, { refetchMs: REFRESH_MS })

/** `GET /api/v1/config/status`. */
export const useConfigStatus = (): Load<ConfigStatus> =>
  useQuery(CONFIG_STATUS_KEY, getConfigStatus, { refetchMs: REFRESH_MS })

/** Ask for the health now (the contact probe); the answer is cached. */
export const fetchHealth = (): Promise<void> => fetchQuery(HEALTH_KEY, getHealth)
