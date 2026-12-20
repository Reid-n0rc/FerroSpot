// The Logs page's lines (#28): the stream's history plus what arrives,
// handed to the page at most every `FLUSH_MS`, so a burst of lines costs
// one render, not one per line.
import { useEffect, useState } from 'react'
import { appendCapped, problems, type LogLine } from './model.ts'
import { openLogStream, type LogStreamState } from './stream.ts'

export const FLUSH_MS = 250

export interface Logs {
  lines: LogLine[]
  state: LogStreamState
  /** Live lines received since the page opened (a reconnect's history is
   * not counted): for the paused view's "new lines" and the announcements. */
  received: number
  /** How many of those were warnings or errors. */
  receivedProblems: number
}

const INITIAL: Logs = { lines: [], state: 'connecting', received: 0, receivedProblems: 0 }

export function useLogs(): Logs {
  const [logs, setLogs] = useState<Logs>(INITIAL)
  useEffect(() => {
    let pending: LogLine[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      timer = undefined
      const more = pending
      pending = []
      setLogs((l) => ({
        ...l,
        lines: appendCapped(l.lines, more),
        received: l.received + more.length,
        receivedProblems: l.receivedProblems + problems(more),
      }))
    }
    const stream = openLogStream({
      history(lines) {
        // The hotspot's whole history replaces what the page had: it holds
        // every line the page had, and what came while it was away.
        pending = []
        clearTimeout(timer)
        timer = undefined
        setLogs((l) => ({ ...l, lines: appendCapped([], lines) }))
      },
      line(line) {
        pending.push(line)
        timer ??= setTimeout(flush, FLUSH_MS)
      },
      state(state) {
        setLogs((l) => (l.state === state ? l : { ...l, state }))
      },
    })
    return () => {
      clearTimeout(timer)
      stream.close()
    }
  }, [])
  return logs
}
