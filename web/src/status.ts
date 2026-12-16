// Map API results to display status: a tone (colour + symbol) and text, so
// status never relies on colour alone.
import type { ConfigStatus, Health } from './api.ts'

export type Load<T> =
  | { state: 'loading' }
  | { state: 'ok'; data: T }
  | { state: 'error'; message: string }

export type Tone = 'ok' | 'warn' | 'error' | 'pending'

export interface Status {
  tone: Tone
  text: string
  detail?: string
}

export function healthStatus(health: Load<Health>): Status {
  switch (health.state) {
    case 'loading':
      return { tone: 'pending', text: 'Checking' }
    case 'error':
      return { tone: 'error', text: 'Unreachable', detail: health.message }
    case 'ok':
      return health.data.status === 'ok'
        ? { tone: 'ok', text: 'Online', detail: `Version ${health.data.version}` }
        : { tone: 'warn', text: 'Degraded', detail: `Reports “${health.data.status}”` }
  }
}

export function configStatus(config: Load<ConfigStatus>): Status {
  switch (config.state) {
    case 'loading':
      return { tone: 'pending', text: 'Checking' }
    case 'error':
      return { tone: 'error', text: 'Unavailable', detail: config.message }
    case 'ok':
      if (!config.data.present) {
        return { tone: 'warn', text: 'Not configured', detail: 'No config file yet' }
      }
      if (!config.data.valid) {
        return { tone: 'error', text: 'Invalid', detail: config.data.error ?? 'Unknown error' }
      }
      return { tone: 'ok', text: 'Valid' }
  }
}
