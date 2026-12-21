// The Logs page's own connection (#28): the typed stream with only the `log`
// topic. It starts with a `snapshot` whose `logs` is every line the hotspot
// keeps, then one `log` event per new line. Log lines carry no event id, so
// a reconnect can't replay what it missed: after any error this opens a new
// stream (a new EventSource sends no `Last-Event-ID`), whose snapshot has
// the whole history again.
import { STREAM_URL } from '../feed.ts'
import { retryDelay } from '../stream.ts'
import { decodeLogLine, decodeLogLines, type LogLine } from './model.ts'
import { withBase } from '../base.ts'

export const LOG_STREAM_URL = `${STREAM_URL}?topics=log`

export type LogStreamState = 'connecting' | 'open' | 'error'

export interface LogStreamHandlers {
  /** Every line the hotspot keeps, oldest first: on each (re)connect. */
  history(lines: LogLine[]): void
  /** One new line. */
  line(line: LogLine): void
  state(s: LogStreamState): void
}

export interface LogStream {
  close(): void
}

export function openLogStream(on: LogStreamHandlers, url = LOG_STREAM_URL): LogStream {
  let source: EventSource | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  let stopped = false

  const connect = () => {
    timer = undefined
    on.state('connecting')
    const es = new EventSource(withBase(url))
    source = es
    es.addEventListener('snapshot', (ev) => {
      if (es !== source) return
      attempt = 0
      let logs: unknown
      try {
        logs = (JSON.parse((ev as MessageEvent<string>).data) as { logs?: unknown }).logs
      } catch {
        logs = undefined
      }
      on.history(decodeLogLines(logs))
      on.state('open')
    })
    es.addEventListener('log', (ev) => {
      if (es !== source) return
      let line: LogLine | undefined
      try {
        line = decodeLogLine(JSON.parse((ev as MessageEvent<string>).data))
      } catch {
        line = undefined
      }
      if (line) on.line(line)
    })
    es.addEventListener('error', () => {
      if (es !== source || stopped) return
      on.state('error')
      // Start again with a fresh snapshot rather than the browser's own
      // retry, which would resume without the lines in between.
      es.close()
      source = undefined
      timer = setTimeout(connect, retryDelay(attempt++))
    })
  }

  connect()
  return {
    close() {
      stopped = true
      clearTimeout(timer)
      source?.close()
    },
  }
}
