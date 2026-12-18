// Live status feed: `/api/v1/status/stream` (Server-Sent Events). The server
// sends the full snapshot first and again after every change, so the client
// only ever replaces its state. EventSource reconnects on its own.
import { createContext, useContext, useEffect, useState } from 'react'

/** One call, from its start to its end (`crates/ferrospot/src/feed.rs`). */
export interface Call {
  mode: string
  /** `rf` (heard on the radio) or `network`. */
  source: string
  slot?: number
  from: string
  from_id?: number
  to: string
  started: string
  /** Absent while the call is active. */
  duration_s?: number
  ber_pct?: number
  loss_pct?: number
  rssi_dbm?: number
  /** `start` (active), `end`, `lost`, `timeout`, `rejected`, `superseded`. */
  state: string
}

export interface Snapshot {
  /** Whether the server's feed is connected to the MQTT broker. */
  connected: boolean
  mode?: string
  modem_open?: boolean
  modem_problem?: string
  ysf_link?: string
  /** Service name → timestamp of its last message. */
  services: Record<string, string>
  /** Newest first. */
  last_heard: Call[]
}

export type StreamState = 'connecting' | 'open' | 'error'

export interface Feed {
  stream: StreamState
  snapshot?: Snapshot
}

export const STREAM_URL = '/api/v1/status/stream'

export function useStatusFeed(): Feed {
  const [feed, setFeed] = useState<Feed>({ stream: 'connecting' })
  useEffect(() => {
    const es = new EventSource(STREAM_URL)
    es.addEventListener('status', (ev) => {
      try {
        const snapshot = JSON.parse((ev as MessageEvent<string>).data) as Snapshot
        setFeed({ stream: 'open', snapshot })
      } catch {
        // A malformed event leaves the last good snapshot on screen.
      }
    })
    es.addEventListener('open', () => setFeed((f) => ({ ...f, stream: 'open' })))
    es.addEventListener('error', () => setFeed((f) => ({ ...f, stream: 'error' })))
    return () => es.close()
  }, [])
  return feed
}

/** The app opens one stream (App.tsx) and shares it: the status bar, the
 * dashboard and the palette all read the same snapshot. */
export const FeedContext = createContext<Feed>({ stream: 'connecting' })

export const useFeed = () => useContext(FeedContext)

/** The calls in a snapshot, or none if the list is missing or malformed. */
export function callsOf(snapshot: Snapshot | undefined): Call[] {
  return Array.isArray(snapshot?.last_heard) ? snapshot.last_heard : []
}

/** Current time, refreshed every `ms` (for "12 s ago" and live durations). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}
