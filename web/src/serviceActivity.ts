// Global "applying / restarting services" state, shown in the site header on
// every page. The config editor (#40) sets it around an apply; anything can
// read it. A tiny external store, so setting it doesn't re-render the tree.
import { useSyncExternalStore } from 'react'
import { t } from './i18n/index.ts'
import type { Status } from './status.ts'

export type ServiceActivity =
  | { state: 'idle' }
  | { state: 'applying' }
  | { state: 'restarting'; services: string[] }

export const IDLE: ServiceActivity = { state: 'idle' }

/** Header status for the activity, or `undefined` when there is nothing to show. */
export function activityStatus(activity: ServiceActivity): Status | undefined {
  switch (activity.state) {
    case 'idle':
      return undefined
    case 'applying':
      return { tone: 'pending', text: 'Applying configuration' }
    case 'restarting':
      if (activity.services.length === 0) {
        return { tone: 'pending', text: 'Restarting services' }
      }
      return {
        tone: 'pending',
        text: t('services.restarting', { count: activity.services.length }),
        detail: activity.services.join(', '),
      }
  }
}

let current: ServiceActivity = IDLE
const listeners = new Set<() => void>()

export function setServiceActivity(next: ServiceActivity): void {
  current = next
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

const getActivity = () => current

export function useServiceActivity(): ServiceActivity {
  return useSyncExternalStore(subscribe, getActivity)
}
