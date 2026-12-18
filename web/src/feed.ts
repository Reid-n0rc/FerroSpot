// Live status feed: `/api/v1/status/stream` (Server-Sent Events). The server
// sends the full snapshot first and again after every change, so the client
// only ever replaces its state. stream.ts checks each frame and reconnects;
// connection.ts shares one stream with the whole app (`useStatusFeed`).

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
  /** The last frame failed the checks; `snapshot` is the last good one. */
  unreadable?: boolean
}

/** The feed with only the snapshot fields `K`: what one card reads
 * (`useFeedSlice` in connection.ts). A whole `Feed` fits it too. */
export type FeedOf<K extends keyof Snapshot> = Omit<Feed, 'snapshot'> & {
  snapshot?: Pick<Snapshot, K>
}

export const STREAM_URL = '/api/v1/status/stream'

/** The calls in a snapshot, or none before the first one. */
export function callsOf(snapshot: Pick<Snapshot, 'last_heard'> | undefined): Call[] {
  return snapshot?.last_heard ?? []
}
