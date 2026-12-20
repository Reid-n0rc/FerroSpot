import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import FirstStart from '../dashboard/FirstStart.tsx'
import { LiveCard } from '../dashboard/live.tsx'
import SatellitesSlot from '../gps/SatellitesSlot.tsx'
import { useMasonry } from '../dashboard/masonry.ts'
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
import { layoutChanged, useLayoutSync } from '../dashboard/layoutSync.ts'
import { reducedMotion, useDeviceClass } from '../deviceClass.ts'
import Icon, { type IconName } from '../icons.tsx'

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

function DesktopGrid({ render, revision }: { render: RenderCard; revision: number }) {
  const [layout, setLayoutState] = useState<Layout>(() => loadLayout(window.localStorage))
  const [seen, setSeen] = useState(revision)
  if (seen !== revision) {
    // A layout from the hotspot replaced this browser's (set during render,
    // so the old order is never painted).
    setSeen(revision)
    setLayoutState(loadLayout(window.localStorage))
  }
  const [editing, setEditing] = useState(false)
  const [dragging, setDragging] = useState<CardId | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  useMasonry(grid)
  const setLayout = (next: Layout) => {
    saveLayout(window.localStorage, next)
    setLayoutState(next)
    layoutChanged()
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
      <FirstStart />
      <div className="grid" ref={grid} data-editing={editing || undefined}>
        {visible.map((id, i) => (
          <div
            key={id}
            className={`card-slot slot-${id}`}
            data-card={id}
            data-span={id === 'activity' ? 2 : undefined}
            data-dragging={dragging === id || undefined}
          >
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
        {/* Not a layout card until the card catalogue (#296): shown last,
            while the hotspot offers it and the display settings keep it. */}
        {!editing && <SatellitesSlot />}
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

function PagedDashboard({ device, render, revision }: { device: PagedDevice; render: RenderCard; revision: number }) {
  const [layout, setLayoutState] = useState<PagedLayout>(() => loadPaged(window.localStorage, device))
  const [seen, setSeen] = useState(revision)
  if (seen !== revision) {
    setSeen(revision)
    setLayoutState(loadPaged(window.localStorage, device))
  }
  const [editing, setEditing] = useState(false)
  const edit = (next: PagedLayout) => {
    savePaged(window.localStorage, device, next)
    setLayoutState(next)
    layoutChanged()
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
      <FirstStart />
      <Pager device={device} layout={layout} editing={editing} render={render} edit={edit} />
    </>
  )
}

/** Draws a card with its data (dashboard/live.tsx). */
const render: RenderCard = (id, variant) => <LiveCard id={id} variant={variant} />

/** The `/` page: curated per device class (docs/ux.md). It reads no live
 * data itself: each card subscribes to its own slice (#35), so a feed frame
 * never re-renders the page or the layout around the cards. */
export default function Dashboard() {
  const device = useDeviceClass()
  // Signed in, the layout follows the account; viewers start from the
  // station default (#296).
  const revision = useLayoutSync()
  return (
    <div className="dashboard" data-device={device}>
      {device === 'desktop' ? (
        <DesktopGrid render={render} revision={revision} />
      ) : (
        <PagedDashboard key={device} device={device} render={render} revision={revision} />
      )}
    </div>
  )
}
