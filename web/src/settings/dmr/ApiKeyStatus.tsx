// The key check line under a BrandMeister network's API key (#508, the
// field's `warning` in pages.ts, so it is in the field's description): Key
// works, Refused, Couldn't reach, or Not checked yet, each with its icon.
// Read from the shared `GET /api/v1/links` store; asked again after an apply
// and, while the check is still to come, every `KEY_POLL_MS`.
import { useEffect } from 'react'
import { t } from '../../i18n/index.ts'
import { refreshLinks, useProvider } from '../../links/store.ts'
import ToneIcon from '../../ToneIcon.tsx'
import type { WarningProps } from '../Fields.tsx'
import { KEY_CHECK_TONE, KEY_CHECK_WORDS, keyCheck } from './apiKey.ts'

/** How often a key waiting for its check is asked about. The hotspot checks
 * at most once a minute (`bm_api::MIN_GAP`), within 10 s. */
export const KEY_POLL_MS = 15_000

export default function ApiKeyStatus({ id, path, editor }: WarningProps) {
  const { provider } = useProvider('dmr')
  const state = keyCheck(editor.saved, editor.draft, path, provider?.apiKey)
  const saved = editor.saved
  const shown = state !== undefined
  // An apply changes what was checked: the report is asked for again.
  useEffect(() => {
    if (shown) void refreshLinks()
  }, [saved, shown])
  const waiting = state === 'notChecked'
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void refreshLinks(), KEY_POLL_MS)
    return () => clearInterval(timer)
  }, [waiting])
  if (!state) return null
  return (
    <span className="cfg-keycheck" id={id} data-tone={KEY_CHECK_TONE[state]}>
      <ToneIcon tone={KEY_CHECK_TONE[state]} />
      <span>{t(KEY_CHECK_WORDS[state])}</span>
    </span>
  )
}
