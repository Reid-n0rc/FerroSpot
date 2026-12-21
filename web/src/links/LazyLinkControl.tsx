// The link control in its own chunk (#241): the dashboard and the status
// bar's sheets load it only when one opens, so their first paint doesn't
// carry it (decision 22's bundle budget).
import { Suspense } from 'react'
import { useSignedIn } from '../auth/session.ts'
import { lazyPage } from '../chunk.ts'
import { t } from '../i18n/index.ts'

const LinkControl = lazyPage(() => import('./LinkControl.tsx'))

/** The link control for `mode`, for someone signed in; nothing otherwise. */
export default function LazyLinkControl({ mode }: { mode: 'ysf' | 'dmr' }) {
  const signedIn = useSignedIn()
  if (!signedIn) return null
  return (
    <Suspense fallback={<p className="detail">{t('links.loading')}</p>}>
      <LinkControl mode={mode} />
    </Suspense>
  )
}
