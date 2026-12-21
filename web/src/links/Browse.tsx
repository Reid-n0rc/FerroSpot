// *Browse* (#424): the button that opens the browse view, generic over a
// mode's targets. On a page it opens a sheet (full height on phones); inside a
// sheet already (the Networks card's and the pills' sheets) it opens in place,
// since one sheet never opens over another (docs/ux.md → Navigation). The
// view itself is its own chunk, loaded on the first open (NFR-1).
import { Suspense, useCallback, useId, useRef, useState } from 'react'
import { lazyPage } from '../chunk.ts'
import { t } from '../i18n/index.ts'
import Icon from '../icons.tsx'
import Sheet from '../Sheet.tsx'
import { useInSheet } from '../sheetContext.ts'
import type { TargetBrowserProps } from './TargetBrowser.tsx'
import type { Target } from './targets.ts'

const TargetBrowser = lazyPage(() => import('./TargetBrowser.tsx'))

export interface BrowseProps extends Omit<TargetBrowserProps, 'autoFocus'> {
  /** The button's words. */
  button: string
  /** The sheet's title. */
  title: string
}

export default function Browse({ button, title, onPick, ...rest }: BrowseProps) {
  const inSheet = useInSheet()
  const [open, setOpen] = useState(false)
  const id = useId()
  const opener = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  const pick = (target: Target) => {
    onPick(target)
    setOpen(false)
    // In place, the view goes away under the focus: give it back to the
    // button (a sheet does that itself).
    if (inSheet) opener.current?.focus()
  }
  const view = (
    <Suspense fallback={<p className="detail">{t('links.browse.loading')}</p>}>
      <TargetBrowser {...rest} onPick={pick} autoFocus />
    </Suspense>
  )
  return (
    <div className="browse-open">
      <button
        ref={opener}
        type="button"
        className="button"
        aria-haspopup={inSheet ? undefined : 'dialog'}
        aria-expanded={inSheet ? open : undefined}
        aria-controls={inSheet && open ? id : undefined}
        onClick={() => setOpen(!open)}
        data-testid={`browse-open-${rest.mode}`}
      >
        <Icon name="search" />
        {button}
      </button>
      {open &&
        (inSheet ? (
          <div id={id} className="browse-inline">
            {view}
          </div>
        ) : (
          <Sheet title={title} onClose={close} className="browse-sheet" testId={`browse-sheet-${rest.mode}`}>
            {view}
          </Sheet>
        ))}
    </div>
  )
}
