import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useAvailableCards } from '../dashboard/availability.ts'
import { LiveCard } from '../dashboard/live.tsx'
import { migrateSatellitesPref } from '../dashboard/migrate.ts'
import { useMasonry } from '../dashboard/masonry.ts'
import {
  CARD_IDS,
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
import { reducedMotion, useDeviceClass, type DeviceClass } from '../deviceClass.ts'
import { list } from '../format.ts'
import { t } from '../i18n/index.ts'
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

/** Edit layout, Reset, and Add card: the hidden cards to restore, and the
 * optional cards this hotspot can't show yet, with what each needs. */
function Toolbar({
  editing,
  setEditing,
  hidden,
  unavailable,
  onShow,
  onReset,
}: {
  editing: boolean
  setEditing: (on: boolean) => void
  /** Hidden cards that can be shown now. */
  hidden: CardId[]
  /** Optional cards this device class shows, but the hotspot can't now. */
  unavailable: CardId[]
  onShow: (id: CardId) => void
  onReset: () => void
}) {
  const [said, setSaid] = useState({ n: 0, text: '' })
  const show = (id: CardId) => {
    onShow(id)
    const text = t('dashboard.addCard.shown', { card: CARDS[id].title })
    setSaid((s) => ({ n: s.n + 1, text }))
  }
  return (
    <div className="dash-toolbar">
      <h1 tabIndex={-1}>Dashboard</h1>
      {editing && hidden.length > 0 && (
        <div className="chips" role="group" aria-label={t('dashboard.addCard.group')}>
          {hidden.map((id) => (
            <button key={id} type="button" className="chip" onClick={() => show(id)}>
              <Icon name="show" />
              {t('dashboard.addCard.show', { card: CARDS[id].title })}
            </button>
          ))}
        </div>
      )}
      {editing && unavailable.length > 0 && (
        <p className="cards-unavailable" data-testid="cards-unavailable">
          {t('dashboard.addCard.unavailable', {
            cards: list(
              unavailable.flatMap((id) => {
                const optional = CARDS[id].optional
                return optional ? [t('dashboard.addCard.unavailableCard', { card: CARDS[id].title, needs: t(optional.hint) })] : []
              }),
            ),
          })}
        </p>
      )}
      {/* One region, always there (one just inserted is often not read).
          Every other add ends in a no-break space, so the same words are a
          change and are said again. */}
      <p className="visually-hidden" role="status">
        {editing ? said.text + (said.n % 2 === 0 && said.text !== '' ? '\u00a0' : '') : ''}
      </p>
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
  const available = useAvailableCards()
  const grid = useRef<HTMLDivElement>(null)
  useMasonry(grid)
  const setLayout = (next: Layout) => {
    saveLayout(window.localStorage, next)
    setLayoutState(next)
    layoutChanged()
  }
  // A card the hotspot can't show now keeps its slot, drawn nowhere.
  const visible = layout.order.filter((id) => !layout.hidden.includes(id) && available.includes(id))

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
        hidden={layout.hidden.filter((id) => available.includes(id))}
        unavailable={unavailableOn('desktop', available)}
        onShow={(id) => setLayout({ ...layout, hidden: layout.hidden.filter((c) => c !== id) })}
        onReset={() => setLayout(defaultLayout())}
      />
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
                <IconButton icon="up" label={`Move ${CARDS[id].title} up`} disabled={i === 0} onClick={() => setLayout({ ...layout, order: moveBy(layout, id, -1, available) })} />
                <IconButton
                  icon="down"
                  label={`Move ${CARDS[id].title} down`}
                  disabled={i === visible.length - 1}
                  onClick={() => setLayout({ ...layout, order: moveBy(layout, id, 1, available) })}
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

function PagedDashboard({ device, render, revision }: { device: PagedDevice; render: RenderCard; revision: number }) {
  const [layout, setLayoutState] = useState<PagedLayout>(() => loadPaged(window.localStorage, device))
  const [seen, setSeen] = useState(revision)
  if (seen !== revision) {
    setSeen(revision)
    setLayoutState(loadPaged(window.localStorage, device))
  }
  const [editing, setEditing] = useState(false)
  // TODO(#296 part C): filter unavailable cards once one shows on phone/tablet
  const available = useAvailableCards()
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
        hidden={layout.hidden.filter((id) => available.includes(id))}
        unavailable={unavailableOn(device, available)}
        onShow={(id) => edit(showPaged(layout, id, device))}
        onReset={() => edit(defaultPaged(device))}
      />
      <Pager device={device} layout={layout} editing={editing} render={render} edit={edit} />
    </>
  )
}

/** Optional cards `device` shows that the hotspot can't show now. */
const unavailableOn = (device: DeviceClass, available: readonly CardId[]): CardId[] =>
  CARD_IDS.filter((id) => CARDS[id].optional !== undefined && variantOf(id, device) !== null && !available.includes(id))

/** Draws a card with its data (dashboard/live.tsx). */
const render: RenderCard = (id, variant) => <LiveCard id={id} variant={variant} />

/** The `/` page: curated per device class (docs/ux.md). It reads no live
 * data itself: each card subscribes to its own slice (#35), so a feed frame
 * never re-renders the page or the layout around the cards. */
export default function Dashboard() {
  const device = useDeviceClass()
  // Before the layout is first read: the old Satellites display setting
  // becomes the card's place in the layout (#296 part B), once.
  useState(migrateSatellitesPref)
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
