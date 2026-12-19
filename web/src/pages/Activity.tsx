// `/activity` (#39, docs/ux.md "Page map"): every call the history holds
// (activity/history.ts), with callsign search, mode, target, RF/Net and time
// range filters, a heartbeat bar of what matches, and a detail sheet per
// call. The list is windowed (activity/virtual.ts) and turns into cards on
// narrow screens (CSS container query), with no sideways scroll.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import CallDetail from '../activity/CallDetail.tsx'
import {
  callFilter,
  filterOptions,
  filtersQuery,
  isFiltered,
  MAX_FILTER_LENGTH,
  NO_FILTERS,
  parseFilters,
  RANGES,
  resultSummary,
  SOURCES,
  type Filters,
} from '../activity/filters.ts'
import HeartbeatBar from '../activity/HeartbeatBar.tsx'
import { HISTORY_CAP, useCallHistory } from '../activity/history.ts'
import { moveFocus, rowWindow } from '../activity/virtual.ts'
import { useConnectionLost } from '../connection.ts'
import type { Call } from '../feed.ts'
import { callDuration, callKeys, callMode, callNote, callSource, clock, isActive } from '../format.ts'
import { replace, useSearch } from '../location.ts'
import { ROUTES } from '../routes.ts'
import Sheet from '../Sheet.tsx'
import { direction } from '../statusBar.ts'
import { useMinute, useNow } from '../ticker.ts'
import ToneIcon from '../ToneIcon.tsx'
import Callsign from '../tiles/Callsign.tsx'
import ModeTag from '../tiles/ModeTag.tsx'
import Skeleton from '../tiles/Skeleton.tsx'
import StatusChip from '../tiles/StatusChip.tsx'
import './activity.css'

interface Row {
  call: Call
  key: string
}

const SUMMARY = ROUTES.find((r) => r.id === 'activity')!.summary

/** Row height until the first row is measured (CSS sets the real one). */
const DEFAULT_ROW_PX = 48

export default function Activity() {
  const history = useCallHistory()
  const stale = useConnectionLost() && history.ready
  const live = history.stream === 'open'
  const search = useSearch()
  const filters = useMemo(() => parseFilters(search), [search])
  const setFilters = useCallback((next: Filters) => replace(window.location.pathname + filtersQuery(next)), [])
  const minute = useMinute()

  const rows = useMemo(() => {
    const keys = callKeys(history.calls)
    return history.calls.map((call, i): Row => ({ call, key: keys[i]! }))
  }, [history.calls])
  const shown = useMemo(() => {
    const keep = callFilter(filters, minute * 60_000 + 59_999)
    return rows.filter((r) => keep(r.call))
  }, [rows, filters, minute])
  const shownCalls = useMemo(() => shown.map((r) => r.call), [shown])

  const [open, setOpen] = useState<Row | null>(null)
  const close = useCallback(() => setOpen(null), [])
  const onOpen = useCallback((row: Row) => setOpen(row), [])
  // The sheet follows its call as it updates (an active call ends).
  const openCall = open && (rows.find((r) => r.key === open.key)?.call ?? open.call)

  const filtered = isFiltered(filters)
  return (
    <section className="page activity-page" aria-labelledby="page-title" data-testid="page-activity">
      <div className="activity-title">
        <h1 id="page-title" tabIndex={-1}>
          Activity
        </h1>
        {stale && <StatusChip tone="warn" text="Not live: last known values" testId="not-live" />}
      </div>
      <p className="page-summary">{SUMMARY}</p>
      <FilterBar filters={filters} calls={history.calls} onChange={setFilters} />
      {!history.ready && history.stream !== 'error' ? (
        <div aria-busy="true">
          <Skeleton lines={6} />
        </div>
      ) : !history.ready ? (
        <p className="empty">Calls show here once the live feed reconnects.</p>
      ) : (
        <>
          <HeartbeatBar calls={shownCalls} />
          <p className="activity-count" role="status" data-testid="activity-count">
            {resultSummary(shown.length, rows.length, filtered)}
          </p>
          {rows.length === 0 ? (
            <p className="empty">No radio activity yet. Calls show here as they are heard.</p>
          ) : shown.length === 0 ? (
            <p className="empty">
              No calls match these filters.{' '}
              <button type="button" className="button" onClick={() => setFilters(NO_FILTERS)}>
                Clear filters
              </button>
            </p>
          ) : (
            <CallList rows={shown} live={live} onOpen={onOpen} />
          )}
          <p className="detail activity-end">
            Calls heard while FerroSpot is open in this browser, up to the last {HISTORY_CAP}. Reloading the page
            starts again from the hotspot&apos;s recent calls.
          </p>
        </>
      )}
      {open && openCall && (
        <Sheet title={<Callsign callsign={openCall.from} />} onClose={close} testId="call-sheet">
          <CallDetail call={openCall} live={live} />
          {filters.call !== openCall.from && (
            <p>
              <button
                type="button"
                className="button"
                onClick={() => {
                  setFilters({ ...filters, call: openCall.from })
                  close()
                }}
              >
                Show calls from <bdi className="mono">{openCall.from}</bdi>
              </button>
            </p>
          )}
        </Sheet>
      )}
    </section>
  )
}

// --- Filters ---------------------------------------------------------------

function FilterBar({
  filters,
  calls,
  onChange,
}: {
  filters: Filters
  calls: readonly Call[]
  onChange: (f: Filters) => void
}) {
  const id = useId()
  const { modes, targets } = useMemo(() => filterOptions(calls, filters), [calls, filters])
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch })
  return (
    <form className="activity-filters" role="search" aria-label="Filter calls" onSubmit={(e) => e.preventDefault()}>
      <div className="field field-call">
        <label htmlFor={`${id}-call`}>Callsign or DMR ID</label>
        <input
          id={`${id}-call`}
          type="search"
          value={filters.call}
          maxLength={MAX_FILTER_LENGTH}
          placeholder="e.g. N0CALL or 1234567"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(e) => set({ call: e.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-mode`}>Mode</label>
        <select id={`${id}-mode`} value={filters.mode} onChange={(e) => set({ mode: e.target.value })}>
          <option value="">All modes</option>
          {modes.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-to`}>Target</label>
        <select id={`${id}-to`} value={filters.to} onChange={(e) => set({ to: e.target.value })}>
          <option value="">All targets</option>
          {targets.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-range`}>Time</label>
        <select
          id={`${id}-range`}
          value={filters.range}
          onChange={(e) => set({ range: e.target.value as Filters['range'] })}
        >
          {RANGES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <span className="field-label" id={`${id}-source`}>
          Source
        </span>
        <div className="chips" role="group" aria-labelledby={`${id}-source`}>
          {SOURCES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="chip"
              aria-pressed={filters.source === value}
              onClick={() => set({ source: value })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {isFiltered(filters) && (
        <button type="button" className="button ghost activity-clear" onClick={() => onChange(NO_FILTERS)}>
          Clear filters
        </button>
      )}
    </form>
  )
}

// --- The list --------------------------------------------------------------

/** The scrolling element the page sits in: `<main>` in the app shell. */
const scrollerOf = (el: HTMLElement): HTMLElement | null => el.closest('main')

/** Only the rows in view are drawn; one Tab stop, arrow keys move between
 * rows (roving tabindex), Enter opens a row. */
function CallList({ rows, live, onOpen }: { rows: Row[]; live: boolean; onOpen: (r: Row) => void }) {
  const list = useRef<HTMLUListElement>(null)
  const hint = useId()
  const [view, setView] = useState({ top: 0, height: window.innerHeight })
  const [rowH, setRowH] = useState(DEFAULT_ROW_PX)
  const [focus, setFocus] = useState(0)
  /** The row an arrow key moved to, focused once it is drawn. */
  const moveTo = useRef<number>(undefined)
  const current = Math.min(focus, rows.length - 1)

  // Follow the scroll and the window size.
  useEffect(() => {
    // Mounted by now: effects run after the list is in the DOM.
    const el = list.current!
    const scroller = scrollerOf(el)
    const measure = () => {
      // Rows take their height from CSS (taller as cards): use what was drawn.
      const h = el.querySelector('li')?.offsetHeight
      if (h) setRowH(h)
      const top = scroller ? scroller.getBoundingClientRect().top : 0
      const next = {
        top: top - el.getBoundingClientRect().top,
        height: scroller?.clientHeight || window.innerHeight,
      }
      setView((v) => (v.top === next.top && v.height === next.height ? v : next))
    }
    let frame = 0
    const schedule = () => {
      if (frame === 0) {
        frame = requestAnimationFrame(() => {
          frame = 0
          measure()
        })
      }
    }
    measure()
    const target = scroller ?? window
    target.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    // The page can change width without the window doing so (the sidebar).
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined
    resize?.observe(el)
    return () => {
      resize?.disconnect()
      cancelAnimationFrame(frame)
      target.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])

  // After an arrow key, focus the row it moved to (drawn now, as the pin).
  useLayoutEffect(() => {
    if (moveTo.current === undefined) return
    list.current?.querySelector<HTMLElement>(`[data-index="${moveTo.current}"] button`)?.focus()
    moveTo.current = undefined
  })

  const win = rowWindow(rows.length, rowH, view.top, view.height, current)
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const next = moveFocus(e.key, current, rows.length, Math.floor(view.height / rowH) - 1)
    if (next === undefined) return
    e.preventDefault()
    moveTo.current = next
    setFocus(next)
  }
  return (
    <div className="activity-calls">
      <p id={hint} className="visually-hidden">
        Use the arrow keys, Page Up, Page Down, Home and End to move between calls, and Enter to open one.
      </p>
      <div className="activity-head" aria-hidden="true">
        <span>Time</span>
        <span>Callsign</span>
        <span>Mode</span>
        <span>Target</span>
        <span>Source</span>
        <span className="activity-head-dur">Duration</span>
      </div>
      <ul
        ref={list}
        className="activity-list"
        aria-label="Calls, newest first"
        aria-describedby={hint}
        data-testid="activity-list"
        style={{ height: win.height }}
        onKeyDown={onKeyDown}
      >
        {win.indices.map((i) => {
          const row = rows[i]!
          return (
            <ActivityRow
              key={row.key}
              row={row}
              index={i}
              count={rows.length}
              top={i * rowH}
              tabbable={i === current}
              live={live}
              onOpen={onOpen}
              onFocus={setFocus}
            />
          )
        })}
      </ul>
    </div>
  )
}

/** A call on air with its running time: the only part of a row that ticks. */
function OnAirTimer({ call }: { call: Call }) {
  return <>{callDuration(call, useNow())}</>
}

/** One call. Its visible text, in order, is its accessible name (WCAG 2.5.3,
 * see #151): words the layout carries visually ("to", "on air") are added
 * as hidden text instead of a separate label. */
const ActivityRow = memo(function ActivityRow({
  row,
  index,
  count,
  top,
  tabbable,
  live,
  onOpen,
  onFocus,
}: {
  row: Row
  index: number
  count: number
  top: number
  tabbable: boolean
  live: boolean
  onOpen: (r: Row) => void
  onFocus: (i: number) => void
}) {
  const { call } = row
  const active = isActive(call)
  const onAir = active && live
  const note = callNote(call)
  return (
    <li
      data-index={index}
      data-active={onAir || undefined}
      aria-setsize={count}
      aria-posinset={index + 1}
      style={{ top }}
    >
      <button
        type="button"
        className="arow"
        tabIndex={tabbable ? 0 : -1}
        onFocus={() => onFocus(index)}
        onClick={() => {
          onFocus(index)
          onOpen(row)
        }}
      >
        <span className="arow-time">{clock(call.started)}</span>
        <span className="arow-who">
          <Callsign callsign={call.from} id={call.from_id} name={call.name} />
          {note && (
            <span className="badge call-note" data-tone="warn">
              <ToneIcon tone="warn" />
              <span className="arow-note-text">{note}</span>
            </span>
          )}
        </span>
        <span className="arow-mode">
          <ModeTag mode={call.mode} label={callMode(call)} />
        </span>
        <span className="arow-to">
          <span className="visually-hidden">to </span>
          <bdi className="mono">{call.to}</bdi>
        </span>
        <span className="arow-src">{callSource(call)}</span>
        <span className="arow-dur">
          {onAir ? (
            <span className="dir-tag" data-dir={direction(call)}>
              <span className="live-dot" aria-hidden="true" />
              <span className="visually-hidden">on air </span>
              <OnAirTimer call={call} />
            </span>
          ) : active ? (
            <StatusChip tone="pending" text="Was on air" />
          ) : (
            callDuration(call, 0)
          )}
        </span>
      </button>
    </li>
  )
})
