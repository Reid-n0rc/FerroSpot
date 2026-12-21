import { useId, useRef, type ReactNode } from 'react'
import { useModal } from './dialog.ts'
import Icon from './icons.tsx'
import { InSheet } from './sheetContext.ts'

/** A modal detail view: slides up from the bottom on phones, a side panel on
 * wider screens (CSS). Escape, the close button or the backdrop close it.
 * `onClose` must be stable (useCallback). */
export default function Sheet({
  title,
  onClose,
  children,
  testId,
  className,
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  testId?: string
  /** Added to the sheet's class, for a sheet laid out its own way. */
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const heading = useId()
  useModal(box, onClose)
  return (
    <div className="overlay" onClick={onClose} data-testid="sheet-backdrop">
      <div
        ref={box}
        className={className ? `sheet ${className}` : 'sheet'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-header">
          <h2 id={heading}>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="sheet-body">
          <InSheet.Provider value={true}>{children}</InSheet.Provider>
        </div>
      </div>
    </div>
  )
}
