// Saving settings (docs/ux.md "Saving settings"): edits collect into a
// sticky bar ("3 changes · restarts DMRGateway"); *Review and apply* opens
// the diff (secrets masked) and the services that restart, then applies,
// now or once the call on air has ended (#179).
import { useCallback, useState } from 'react'
import { t } from '../i18n/index.ts'
import ProblemText from '../ProblemText.tsx'
import Sheet from '../Sheet.tsx'
import ToneIcon from '../ToneIcon.tsx'
import type { Preview } from './api.ts'
import { applyEditor, cancelApply, discard, isDirty, type Editor } from './store.ts'
import type { Doc } from './toml.ts'
import { applyText, canApply, changeText, list, serviceName, settingName, summary } from './words.ts'

function Changes({ preview, draft }: { preview: Preview; draft: Doc }) {
  return (
    <ul className="cfg-changes">
      {preview.changes.map((c) => (
        <li key={c.path}>
          <span className="cfg-change-name">{settingName(c.path, draft)}</span>
          <span className="cfg-change-value" translate="no">
            {changeText(c)}
          </span>
        </li>
      ))}
      {preview.more > 0 && <li className="detail">{t('settings.review.more', { count: preview.more })}</li>}
    </ul>
  )
}

/** The sheet: the diff, the restarts, the call on air, and the apply. */
function ReviewSheet({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  return (
    <Sheet title={t('settings.review.title')} onClose={onClose} testId="config-review">
      <ReviewBody editor={editor} onClose={onClose} />
    </Sheet>
  )
}

/** The diff, the restarts, the call on air, the apply and its result: the
 * review sheet's content, and the setup's last step (#127). `onClose` is
 * the *Done* button's, once there is nothing left to apply. */
export function ReviewBody({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const p = editor.preview
  const a = editor.apply
  const busy = p?.busy ?? []
  const working = a.state === 'applying' || a.state === 'waiting'
  const done = a.state === 'done'
  return (
    <>
      {p && !done && (
        <>
          <h3>{t('settings.review.changesTitle')}</h3>
          <Changes preview={p} draft={editor.draft} />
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
    </>
  )
}

/** The sticky *Review changes* bar, and the sheet it opens. */
export default function ReviewBar({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false)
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
      <div className="cfg-bar" data-testid="config-bar">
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
