// Saving settings (docs/ux.md "Saving settings"): edits collect into a
// sticky bar ("3 changes · restarts DMRGateway"); *Review and apply* opens
// the diff (secrets masked) and the services that restart, then applies,
// now or once the call on air has ended (#179).
import { useCallback, useLayoutEffect, useState } from 'react'
import { t } from '../i18n/index.ts'
import ProblemText from '../ProblemText.tsx'
import Sheet from '../Sheet.tsx'
import ToneIcon from '../ToneIcon.tsx'
import type { Preview } from './api.ts'
import { applyEditor, cancelApply, discard, isDirty, type Editor } from './store.ts'
import type { Doc } from './toml.ts'
import { applyText, canApply, changeText, fieldAt, list, loginRows, serviceName, settingName, summary, talkgroupRows } from './words.ts'

function Changes({ preview, saved, draft }: { preview: Preview; saved: Doc; draft: Doc }) {
  return (
    <ul className="cfg-changes">
      {preview.changes.flatMap((c) =>
        (talkgroupRows(c, saved, draft) ?? loginRows(c, saved, draft) ?? [{ name: settingName(c.path, draft), value: changeText(c, fieldAt(c.path, draft)) }]).map((row) => (
          <li key={`${c.path} ${row.name}`}>
            <span className="cfg-change-name">{row.name}</span>
            <span className="cfg-change-value" translate="no">
              {row.value}
            </span>
          </li>
        )),
      )}
      {preview.more > 0 && <li className="detail">{t('settings.review.more', { count: preview.more })}</li>}
    </ul>
  )
}

/** The sheet: the diff, the restarts, the call on air, and the apply. */
function ReviewSheet({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const p = editor.preview
  const a = editor.apply
  const busy = p?.busy ?? []
  const working = a.state === 'applying' || a.state === 'waiting'
  const done = a.state === 'done'
  return (
    <Sheet title={t('settings.review.title')} onClose={onClose} testId="config-review">
      {p && !done && (
        <>
          <h3>{t('settings.review.changesTitle')}</h3>
          <Changes preview={p} saved={editor.saved} draft={editor.draft} />
          <h3>{t('settings.review.restartsTitle')}</h3>
          <p>
            {p.restarts.length
              ? t('settings.review.restarts', { services: list(p.restarts.map(serviceName)) })
              : t('settings.review.noRestarts')}
          </p>
          {busy.length > 0 && !working && (
            <p className="cfg-warn">
              <ToneIcon tone="warn" />
              <span>{t('settings.review.busy', { modes: list(busy) })}</span>
            </p>
          )}
        </>
      )}
      <p className="cfg-apply-status" role="status" data-state={a.state}>
        <ProblemText text={applyText(a) ?? ''} />
      </p>
      <div className="cfg-actions cfg-review-actions">
        {done || !p ? (
          <button type="button" className="button primary" onClick={onClose}>
            {t('settings.review.close')}
          </button>
        ) : working ? (
          a.state === 'waiting' && (
            <>
              <button type="button" className="button cfg-danger" onClick={() => void applyEditor('now')}>
                {t('settings.apply.nowInstead')}
              </button>
              <button type="button" className="button" onClick={cancelApply}>
                {t('settings.apply.stopWaiting')}
              </button>
            </>
          )
        ) : busy.length > 0 ? (
          <>
            <button type="button" className="button primary" onClick={() => void applyEditor('idle')}>
              {t('settings.apply.whenIdle')}
            </button>
            <button type="button" className="button cfg-danger" onClick={() => void applyEditor('now')}>
              {t('settings.apply.nowInterrupt')}
            </button>
          </>
        ) : (
          <button type="button" className="button primary" onClick={() => void applyEditor('now')}>
            {t('settings.apply.apply')}
          </button>
        )}
      </div>
    </Sheet>
  )
}

/**
 * The most of the window's height the bar may cover while it sticks. A
 * taller bar (very large text on a phone: the summary wraps to many lines and
 * the buttons stack) would leave no room to see the field being edited, so it
 * stays at the foot of the page instead (#349).
 */
const STICKY_MAX = 0.4

/**
 * Keeps `--cfg-bar-h` on the settings page at the bar's real height, which
 * grows when the buttons stack (a narrow screen, larger text). settings.css
 * uses it for the page's bottom room and its controls' scroll margin, so a
 * field that takes focus scrolls clear of the bar (WCAG 2.4.11, #349). A bar
 * over STICKY_MAX of the window is marked `data-unstuck` and takes no room.
 */
function useBarHeight(bar: HTMLElement | null) {
  useLayoutEffect(() => {
    const page = bar?.closest<HTMLElement>('.cfg')
    if (!bar || !page) return
    const measure = () => {
      const height = Math.ceil(bar.getBoundingClientRect().height)
      const tall = height > window.innerHeight * STICKY_MAX
      bar.toggleAttribute('data-unstuck', tall)
      page.style.setProperty('--cfg-bar-h', tall ? '0px' : `${height}px`)
    }
    measure()
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined
    sizes?.observe(bar)
    window.addEventListener('resize', measure)
    return () => {
      sizes?.disconnect()
      window.removeEventListener('resize', measure)
      page.style.removeProperty('--cfg-bar-h')
    }
  }, [bar])
}

/** The sticky *Review changes* bar, and the sheet it opens. */
export default function ReviewBar({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false)
  const [bar, setBar] = useState<HTMLDivElement | null>(null)
  useBarHeight(bar)
  const close = useCallback(() => {
    setOpen(false)
    if (editor.apply.state === 'waiting') cancelApply()
  }, [editor.apply.state])
  const dirty = isDirty(editor)
  const status = applyText(editor.apply)
  if (!dirty && !open && !status) return null
  // The sheet is the bar's sibling, not its child: the sticky bar is a
  // stacking context (z-index 5), and inside it the sheet's overlay would
  // sit under the sticky status bar (z-index 20, decision 76), which then
  // covers the sheet's header and its Close button.
  return (
    <>
      <div className="cfg-bar" data-testid="config-bar" ref={setBar}>
        {/* The sheet has its own status line while it is open. */}
        <p className="cfg-bar-text" role={open ? undefined : 'status'}>
          {dirty ? summary(editor) : status}
        </p>
        {dirty && (
          <div className="cfg-actions">
            <button type="button" className="button ghost" onClick={discard}>
              {t('settings.review.discard')}
            </button>
            <button type="button" className="button primary" disabled={!canApply(editor)} onClick={() => setOpen(true)}>
              {t('settings.review.open')}
            </button>
          </div>
        )}
      </div>
      {open && <ReviewSheet editor={editor} onClose={close} />}
    </>
  )
}
