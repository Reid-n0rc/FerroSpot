// Whether the last attempt to reach the hotspot got an answer (#111). api.ts
// reports every request's outcome and the live feed reports its frames;
// connection.ts turns this into the "lost contact" banner.

let reachable = true
const listeners = new Set<() => void>()

/** `true`: the hotspot answered; `false`: it could not be reached. */
export function reportContact(ok: boolean): void {
  if (ok === reachable) return
  reachable = ok
  listeners.forEach((fn) => fn())
}

export function subscribeContact(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export const isReachable = () => reachable

/** Gateway errors from a proxy in front of the Pi: the Pi itself did not answer. */
export const isGatewayError = (status: number) => status === 502 || status === 504
