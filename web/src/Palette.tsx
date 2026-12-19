import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useModal } from './dialog.ts'
import { useCallHistory } from './activity/history.ts'
import Icon from './icons.tsx'
import { navigate } from './location.ts'
import { useSignedIn } from './auth/session.ts'
import { callsignItems, filterItems, staticItems, type PaletteItem } from './palette.ts'

/** Command palette (Ctrl/Cmd+K): jump to a section, a settings page or a
 * callsign in the activity. A modal combobox; `onClose` must be stable. */
export default function Palette({ onClose }: { onClose: () => void }) {
  // Every callsign the history holds, not only the feed's recent calls.
  const { calls } = useCallHistory()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const signedIn = useSignedIn()
  useModal(box, onClose, input)

  const items = useMemo(
    () => filterItems([...staticItems(signedIn), ...callsignItems(calls)], query),
    [calls, query, signedIn],
  )
  const current = Math.min(active, items.length - 1)

  const choose = (item: PaletteItem | undefined) => {
    if (item?.run) {
      onClose()
      item.run()
      return
    }
    if (!item?.to) return
    onClose()
    navigate(item.to)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((current + step + items.length) % Math.max(1, items.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(items[current])
    }
  }

  return (
    <div className="overlay palette-overlay" onClick={onClose}>
      <div
        ref={box}
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-testid="palette"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="palette-search">
          <Icon name="search" />
          <label htmlFor={`${id}-q`} className="visually-hidden">
            Search pages, settings and callsigns
          </label>
          <input
            ref={input}
            id={`${id}-q`}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={current >= 0 ? `${id}-${current}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            placeholder="Search pages, settings, callsigns…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
          />
          <kbd aria-hidden="true">Esc</kbd>
        </div>
        <ul className="palette-list" role="listbox" id={`${id}-list`} aria-label="Results">
          {items.map((item, i) => (
            <li
              key={item.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === current}
              aria-disabled={item.to || item.run ? undefined : true}
              data-group={item.group}
              onClick={() => choose(item)}
              onMouseMove={() => setActive(i)}
            >
              <Icon name={item.icon} />
              <span className={item.group === 'Callsigns' ? 'callsign' : undefined}>{item.label}</span>
              <span className="palette-hint">{item.hint}</span>
            </li>
          ))}
        </ul>
        {items.length === 0 && <p className="palette-empty">No matches.</p>}
      </div>
    </div>
  )
}
