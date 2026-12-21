// Global "applying / restarting services" state, shown in the site header on
// every page. The config editor (#40) sets it around an apply; anything can
// read it. A tiny external store, so setting it doesn't re-render the tree.
// Beside it, the restarts the server holds back until a call ends (#179),
// from the live stream (an apply "when idle" or an automatic job), which
// the notice under the status bar shows.
import { useSyncExternalStore } from 'react'
import type { RestartWait } from './decode.ts'
import { list } from './format.ts'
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

/** The server's names for its services (`MANAGED` in `apply.rs`), as the
 * programs call themselves; program names are not translated. */
const SERVICE_NAMES: Record<string, string> = {
  mosquitto: 'Mosquitto',
  'mmdvm-host': 'MMDVM-Host',
  dmrgateway: 'DMRGateway',
  ysfgateway: 'YSFGateway',
  'mmdvm-display': 'MMDVM-Display',
  dstargateway: 'DStarGateway',
}

const unique = (items: string[]) => [...new Set(items)]

/** What the restart notice says about the restarts waiting for a call to
 * end (`RestartNotice.tsx`), or `undefined` when there are none. `clock` formats the give-up time (the display
 * settings' clock). */
export function waitStatus(
  waits: readonly RestartWait[],
  clock: (iso: string) => string,
): Status | undefined {
  if (waits.length === 0) return undefined
  const modes = unique(waits.flatMap((w) => w.modes))
  const services = unique(waits.flatMap((w) => w.services)).map((s) => SERVICE_NAMES[s] ?? s)
  const until = new Date(Math.max(...waits.map((w) => w.until)) * 1000).toISOString()
  return {
    tone: 'pending',
    text:
      modes.length > 0
        ? t('services.waitingForCall', { modes: list(modes), services: list(services) })
        : t('services.waitingForCalls', { services: list(services) }),
    detail: t('services.waitingDetail', { time: clock(until) }),
  }
}

let waits: readonly RestartWait[] = []
const waitListeners = new Set<() => void>()

export function setRestartWaits(next: readonly RestartWait[]): void {
  // An unchanged list (the usual `service` event) keeps its identity.
  if (next.length === 0 && waits.length === 0) return
  waits = next
  waitListeners.forEach((fn) => fn())
}

function subscribeWaits(fn: () => void): () => void {
  waitListeners.add(fn)
  return () => {
    waitListeners.delete(fn)
  }
}

const getWaits = () => waits

export function useRestartWaits(): readonly RestartWait[] {
  return useSyncExternalStore(subscribeWaits, getWaits)
}
