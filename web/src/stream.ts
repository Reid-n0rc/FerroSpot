// The live feed's connection: one EventSource, frames checked by
// `decodeSnapshot`, and a reconnect of our own when the browser gives up.
//
// Browsers retry an EventSource by themselves after a network drop, but not
// after an error reply (a proxy's 502, a 503 while the Pi starts): then the
// source is CLOSED for good. Without a retry here, the page would say
// "Reconnecting" forever (#62).
import { decodeHeartbeat, decodeSnapshot } from './decode.ts'
import type { Heartbeat, Snapshot, StreamState } from './feed.ts'

export interface StreamHandlers {
  /** A frame that passed the checks. */
  snapshot(s: Snapshot): void
  /** A `heartbeat` event (#187); `undefined` when its data failed the
   * checks: it still shows the stream is alive. */
  heartbeat?(b: Heartbeat | undefined): void
  /** A frame that did not; the caller keeps the last good snapshot. */
  unreadable(): void
  state(s: StreamState): void
}

/** `EventSource.OPEN` and `.CLOSED`, written out: test doubles may lack them. */
const OPEN = 1
const CLOSED = 2

export const RETRY_MIN_MS = 1_000
/** Short enough that the page is live again soon after the Pi is back. */
export const RETRY_MAX_MS = 15_000

/** Delay before reconnect `attempt` (0, 1, …): doubling from 1 s up to 15 s,
 * with up to 20 % taken off at random so many open pages don't all retry at
 * once. */
export function retryDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** Math.min(attempt, 16))
  return Math.round(base * (1 - 0.2 * random()))
}

export interface StreamControl {
  /** Close for good. */
  close(): void
  /** Reconnect now instead of waiting (the user pressed "Try now").
   * `force`: also when the stream looks open (it has gone silent). */
  retryNow(force?: boolean): void
  /** The stream is open but has gone silent (#187): close it and reconnect
   * with backoff, as after an error reply. */
  stall(): void
}

/** Open the stream at `url`. */
export function openStatusStream(url: string, on: StreamHandlers): StreamControl {
  let es: EventSource | undefined
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const connect = () => {
    timer = undefined
    const source = new EventSource(url)
    es = source
    source.addEventListener('status', (ev) => {
      let snapshot: Snapshot
      try {
        snapshot = decodeSnapshot(JSON.parse((ev as MessageEvent<string>).data))
      } catch (err) {
        console.warn('live feed: unreadable frame', err)
        on.unreadable()
        return
      }
      attempt = 0
      on.snapshot(snapshot)
    })
    source.addEventListener('heartbeat', (ev) => {
      let beat: Heartbeat | undefined
      try {
        beat = decodeHeartbeat(JSON.parse((ev as MessageEvent<string>).data))
      } catch (err) {
        console.warn('live feed: unreadable heartbeat', err)
      }
      on.heartbeat?.(beat)
    })
    source.addEventListener('open', () => {
      attempt = 0
      on.state('open')
    })
    source.addEventListener('error', () => {
      on.state('error')
      if (source.readyState === CLOSED && !stopped && timer === undefined) {
        source.close()
        timer = setTimeout(connect, retryDelay(attempt++))
      }
    })
  }

  connect()
  return {
    close() {
      stopped = true
      clearTimeout(timer)
      es?.close()
    },
    retryNow(force = false) {
      if (stopped || (es?.readyState === OPEN && !force)) return
      clearTimeout(timer)
      es?.close()
      on.state('connecting')
      connect()
    },
    stall() {
      if (stopped) return
      clearTimeout(timer)
      es?.close()
      on.state('error')
      timer = setTimeout(connect, retryDelay(attempt++))
    },
  }
}
