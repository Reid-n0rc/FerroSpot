import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { getConfigStatus, getHealth, type ConfigStatus, type Health } from '../api.ts'
import {
  ActivityCard,
  HealthCard,
  NetworksCard,
  NowCard,
  RadioCard,
  ServicesCard,
} from '../dashboard/cards.tsx'
import {
  CARDS,
  defaultLayout,
  defaultPaged,
  hidePaged,
  loadLayout,
  loadPage,
  loadPaged,
  moveBy,
  moveInPage,
  moveTo,
  moveToPage,
  pageLabel,
  saveLayout,
  savePage,
  savePaged,
  showPaged,
  variantOf,
  type CardId,
  type Layout,
  type PagedDevice,
  type PagedLayout,
  type Variant,
} from '../dashboard/layout.ts'
import { reducedMotion, useDeviceClass } from '../deviceClass.ts'
import { useConnectionLost, useStatusFeed } from '../connection.ts'
import Icon, { type IconName } from '../icons.tsx'
import type { Load } from '../status.ts'
import TileBoundary from '../tiles/TileBoundary.tsx'

/** How often REST status is re-fetched (also on window focus). */
export const REFRESH_MS = 30_000

/** Fetch now, every `REFRESH_MS` and when the window regains focus. The last
 * result stays on screen while a refresh is in flight. */
function useApi<T>(fetcher: (signal: AbortSignal) => Promise<T>): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: 'loading' })
  useEffect(() => {
    let ctrl = new AbortController()
    const load = () => {
      ctrl.abort()
      ctrl = new AbortController()
      const signal = ctrl.signal
      fetcher(signal)
        .then((data) => {
          // A newer request (or unmount) superseded this one.
          if (!signal.aborted) setResult({ state: 'ok', data })
        })
        .catch((err: unknown) => {
          if (!signal.aborted) {
            setResult({
              state: 'error',
              message: err instanceof Error ? err.message : String(err),
            })
          }
        })
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    window.addEventListener('focus', load)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', load)
      ctrl.abort()
    }
  }, [fetcher])
  return result
}

/** Draws one card, each inside its own error boundary (TileBoundary): a fault
 * in one card leaves the others up; the page's ErrorBoundary (App.tsx) is the
 * fallback above them. */
type RenderCard = (id: CardId, variant: Variant) => React.ReactNode

function IconButton({ icon, label, onClick, disabled }: { icon: IconName; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon name={icon} />
    </button>
  )
}

/** Edit layout, Reset and the hidden cards to restore. */
function Toolbar({
  editing,
  setEditing,
  hidden,
  onShow,
  onReset,
}: {
  editing: boolean
  setEditing: (on: boolean) => void
  hidden: CardId[]
  onShow: (id: CardId) => void
  onReset: () => void
}) {
  return (
    <div className="dash-toolbar">
      <h1 tabIndex={-1}>Dashboard</h1>
      {editing && hidden.length > 0 && (
        <div className="chips" role="group" aria-label="Hidden cards">
          {hidden.map((id) => (
            <button key={id} type="button" className="chip" onClick={() => onShow(id)}>
              <Icon name="show" />
              Show {CARDS[id].title}
            </button>
          ))}
        </div>
      )}
      <div className="dash-actions">
        {editing && (
          <button type="button" className="button ghost" onClick={onReset}>
            <Icon name="reset" />
            Reset layout
          </button>
        )}
        <button type="button" className="button" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          <Icon name="layout" />
          {editing ? 'Done' : 'Edit layout'}
        </button>
      </div>
    </div>
  )
}

// --- Desktop: the rearrangeable grid ------------------------------------------

function DesktopGrid({ render }: { render: RenderCard }) {
  const [layout, setLayoutState] = useState<Layout>(() => loadLayout(window.localStorage))
  const [editing, setEditing] = useState(false)
  const [dragging, setDragging] = useState<CardId | null>(null)
  const setLayout = (next: Layout) => {
    saveLayout(window.localStorage, next)
    setLayoutState(next)
  }
  const visible = layout.order.filter((id) => !layout.hidden.includes(id))

  const onPointerDown = (id: CardId) => (e: PointerEvent<HTMLElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setDragging(id)
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!dragging) return
    const over = document.elementFromPoint?.(e.clientX, e.clientY)?.closest<HTMLElement>('[data-card]')
    const target = over?.dataset.card as CardId | undefined
    if (target && target !== dragging) {
      setLayout({ ...layout, order: moveTo(layout.order, dragging, layout.order.indexOf(target)) })
    }
  }
  const endDrag = () => setDragging(null)

  return (
    <>
      <Toolbar
        editing={editing}
        setEditing={setEditing}
        hidden={layout.hidden}
        onShow={(id) => setLayout({ ...layout, hidden: layout.hidden.filter((c) => c !== id) })}
        onReset={() => setLayout(defaultLayout())}
      />
      <div className="grid" data-editing={editing || undefined}>
        {visible.map((id, i) => (
          <div key={id} className={`card-slot slot-${id}`} data-card={id} data-dragging={dragging === id || undefined}>
            {editing && (
              <div className="edit-bar">
                <button
                  type="button"
                  className="icon-button drag-handle"
                  aria-label={`Drag ${CARDS[id].title}`}
                  title="Drag to move"
                  onPointerDown={onPointerDown(id)}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                >
                  <Icon name="grip" />
                </button>
                <span className="edit-title">{CARDS[id].title}</span>
                <IconButton icon="up" label={`Move ${CARDS[id].title} up`} disabled={i === 0} onClick={() => setLayout({ ...layout, order: moveBy(layout, id, -1) })} />
                <IconButton
                  icon="down"
                  label={`Move ${CARDS[id].title} down`}
                  disabled={i === visible.length - 1}
                  onClick={() => setLayout({ ...layout, order: moveBy(layout, id, 1) })}
                />
                <IconButton icon="hide" label={`Hide ${CARDS[id].title}`} onClick={() => setLayout({ ...layout, hidden: [...layout.hidden, id] })} />
              </div>
            )}
            {render(id, 'full')}
          </div>
        ))}
      </div>
    </>
  )
}

// --- Phone and tablet: swipeable pages ----------------------------------------

function Pager({
  device,
  layout,
  editing,
  render,
  edit,
}: {
  device: PagedDevice
  layout: PagedLayout
  editing: boolean
  render: RenderCard
  edit: (next: PagedLayout) => void
}) {
  const { pages } = layout
  const track = useRef<HTMLDivElement>(null)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const [current, setCurrent] = useState(() => loadPage(window.localStorage, device, pages.length))
  const cur = Math.max(0, Math.min(current, pages.length - 1))

  const show = (i: number) => {
    setCurrent(i)
    savePage(window.localStorage, device, i)
  }
  const go = (i: number, focusTab = false) => {
    const to = Math.max(0, Math.min(pages.length - 1, i))
    show(to)
    const el = track.current
    el?.scrollTo?.({ left: to * el.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' })
    if (focusTab) tabs.current[to]?.focus()
  }
  // Open on the remembered page, without animation.
  useEffect(() => {
    const el = track.current
    if (el) el.scrollLeft = cur * el.clientWidth
    // Only on mount: later moves come from swipes or `go`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const onScroll = () => {
    const el = track.current
    if (!el || el.clientWidth === 0) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (i !== cur) show(i)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      go(cur + (e.key === 'ArrowRight' ? 1 : -1), true)
    }
  }

  return (
    <div className="pager" data-device={device}>
      <div className="pager-track" ref={track} onScroll={onScroll} data-testid="pager">
        {pages.map((page, p) => (
          <div
            key={page.join('-')}
            id={`dash-page-${p}`}
            className="pager-page"
            role="tabpanel"
            aria-labelledby={`dash-tab-${p}`}
            inert={p !== cur}
          >
            {page.map((id, i) => (
              <div key={id} className={`card-slot slot-${id}`} data-card={id}>
                {editing && (
                  <div className="edit-bar">
                    <span className="edit-title">{CARDS[id].title}</span>
                    <IconButton icon="left" label={`Move ${CARDS[id].title} to the previous page`} disabled={p === 0} onClick={() => edit(moveToPage(layout, id, -1, device))} />
                    <IconButton icon="up" label={`Move ${CARDS[id].title} up`} disabled={i === 0} onClick={() => edit(moveInPage(layout, id, -1))} />
                    <IconButton icon="down" label={`Move ${CARDS[id].title} down`} disabled={i === page.length - 1} onClick={() => edit(moveInPage(layout, id, 1))} />
                    <IconButton icon="right" label={`Move ${CARDS[id].title} to the next page`} onClick={() => edit(moveToPage(layout, id, 1, device))} />
                    <IconButton icon="hide" label={`Hide ${CARDS[id].title}`} onClick={() => edit(hidePaged(layout, id, device))} />
                  </div>
                )}
                {render(id, variantOf(id, device) ?? 'compact')}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="pager-nav">
        <IconButton icon="left" label="Previous page" disabled={cur === 0} onClick={() => go(cur - 1)} />
        <div role="tablist" aria-label="Dashboard pages" className="pager-dots" onKeyDown={onKeyDown}>
          {pages.map((page, p) => (
            <button
              key={page.join('-')}
              ref={(el) => {
                tabs.current[p] = el
              }}
              id={`dash-tab-${p}`}
              type="button"
              role="tab"
              aria-selected={p === cur}
              aria-controls={`dash-page-${p}`}
              aria-label={`Page ${p + 1} of ${pages.length}: ${pageLabel(page)}`}
              tabIndex={p === cur ? 0 : -1}
              onClick={() => go(p)}
            />
          ))}
        </div>
        <IconButton icon="right" label="Next page" disabled={cur === pages.length - 1} onClick={() => go(cur + 1)} />
      </div>
    </div>
  )
}

function PagedDashboard({ device, render }: { device: PagedDevice; render: RenderCard }) {
  const [layout, setLayoutState] = useState<PagedLayout>(() => loadPaged(window.localStorage, device))
  const [editing, setEditing] = useState(false)
  const edit = (next: PagedLayout) => {
    savePaged(window.localStorage, device, next)
    setLayoutState(next)
  }
  return (
    <>
      <Toolbar
        editing={editing}
        setEditing={setEditing}
        hidden={layout.hidden}
        onShow={(id) => edit(showPaged(layout, id, device))}
        onReset={() => edit(defaultPaged(device))}
      />
      <Pager device={device} layout={layout} editing={editing} render={render} edit={edit} />
    </>
  )
}

/** The `/` page: curated per device class (docs/ux.md). */
export default function Dashboard() {
  const health = useApi<Health>(getHealth)
  const config = useApi<ConfigStatus>(getConfigStatus)
  const feed = useStatusFeed()
  // Cards are marked not live while contact is lost (#111), once there are
  // values to call stale.
  const stale = useConnectionLost() && feed.snapshot !== undefined
  const device = useDeviceClass()

  const render: RenderCard = (id, variant) => {
    switch (id) {
      case 'now':
        return (
          <TileBoundary title="Now" resetKey={feed.snapshot}>
            <NowCard feed={feed} variant={variant} stale={stale} />
          </TileBoundary>
        )
      case 'activity':
        return (
          <TileBoundary title="Activity" className="activity" resetKey={feed.snapshot}>
            <ActivityCard feed={feed} variant={variant} stale={stale} />
          </TileBoundary>
        )
      case 'radio':
        return (
          <TileBoundary title="Radio" resetKey={feed.snapshot}>
            <RadioCard feed={feed} variant={variant} stale={stale} />
          </TileBoundary>
        )
      case 'networks':
        return (
          <TileBoundary title="Networks" resetKey={feed.snapshot}>
            <NetworksCard feed={feed} variant={variant} stale={stale} />
          </TileBoundary>
        )
      case 'services':
        return (
          <TileBoundary title="Services" resetKey={feed.snapshot}>
            <ServicesCard snapshot={feed.snapshot} stale={stale} />
          </TileBoundary>
        )
      case 'health':
        return (
          <TileBoundary title="System health" resetKey={[health, config, feed]}>
            <HealthCard health={health} config={config} feed={feed} />
          </TileBoundary>
        )
    }
  }

  return (
    <div className="dashboard" data-device={device}>
      {device === 'desktop' ? (
        <DesktopGrid render={render} />
      ) : (
        <PagedDashboard key={device} device={device} render={render} />
      )}
    </div>
  )
}
