// The short class's page button (#713, docs/ux.md "Short screens"), in the
// status bar between the health pill and Search: where the dashboard is
// (`1 / 5`), a menu of its pages to go to (the single-pointer way to turn a
// page, WCAG 2.5.1) and *Edit layout*, then *Done* while editing. Drawn only
// while the dashboard's pager is short (pageMenu.ts).
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../i18n/index.ts'
import Icon from '../icons.tsx'
import { useStore } from '../store.ts'
import { pageMenu, type PageMenu } from './pageMenu.ts'

const all = (m: PageMenu | null) => m

/** Where the focus goes once the bar is drawn again. */
type Focus = 'button' | 'done' | 'menu'

export default function PageButton() {
  const menu = useStore(pageMenu, all)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const done = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const focus = useRef<Focus | null>(null)
  const id = useId()
  if (!menu && open) setOpen(false)
  const editing = menu?.editing ?? false
  // Kept until its target is drawn: *Done* comes a render after the menu
  // closes, once the pager has published its editing.
  useLayoutEffect(() => {
    const want = focus.current
    const el =
      want &&
      { done: done.current, button: button.current, menu: panel.current?.querySelector<HTMLElement>('[aria-checked="true"]') }[want]
    if (!el) return
    focus.current = null
    el.focus()
  })
  // A tap outside closes the menu and changes nothing; so does Escape,
  // wherever the focus is, back to the button only from inside the menu.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (box.current?.contains(document.activeElement)) focus.current = 'button'
      setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  if (!menu) return null
  const count = menu.titles.length
  const page = menu.current + 1

  if (editing) {
    return (
      <button
        ref={done}
        type="button"
        className="button sb-done"
        data-done
        data-testid="page-done"
        onClick={() => {
          focus.current = 'button'
          menu.edit(false)
        }}
      >
        {t('dashboard.editDone')}
      </button>
    )
  }

  const choose = (act: () => void, then: Focus) => {
    focus.current = then
    setOpen(false)
    act()
  }
  // Up and Down move through the rows (round), Home and End jump; Tab leaves.
  const onMenuKey = (e: KeyboardEvent) => {
    const rows = [...(panel.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
    const at = rows.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key]
    if (e.key === 'Tab') setOpen(false)
    if (to === undefined) return
    e.preventDefault()
    rows[(to + rows.length) % rows.length]?.focus()
  }
  return (
    <div ref={box} className="sb-pages">
      <button
        ref={button}
        type="button"
        className="sb-page-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-testid="page-button"
        onClick={() => {
          if (!open) focus.current = 'menu'
          setOpen(!open)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          focus.current = 'menu'
          setOpen(true)
        }}
      >
        {/* Read out in words, shown as figures (like the health pill's +N). */}
        <span className="pill" data-tone="neutral" aria-hidden="true">
          {t('dashboard.pagePosition', { page, count })}
        </span>
        <span className="visually-hidden">{t('dashboard.pageName', { page, count, title: menu.titles[menu.current] ?? '' })}</span>
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          className="sb-page-menu"
          role="menu"
          aria-label={t('dashboard.title')}
          onKeyDown={onMenuKey}
          data-testid="page-menu"
        >
          {menu.titles.map((title, p) => (
            <button
              key={p}
              type="button"
              role="menuitemradio"
              aria-checked={p === menu.current}
              tabIndex={-1}
              onClick={() => choose(() => menu.go(p), 'button')}
            >
              <Icon name="check" />
              {title}
            </button>
          ))}
          <div role="separator" />
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => choose(() => menu.edit(true), 'done')}>
            <Icon name="edit" />
            {t('dashboard.editLayout')}
          </button>
        </div>
      )}
    </div>
  )
}
