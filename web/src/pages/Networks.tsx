// Networks (#241, docs/ux.md → Networks): each mode's links now, from the
// live stream, and for someone signed in the link control: link and unlink a
// YSF reflector or FCS room, switch a DMR talkgroup, the parrot test.
import { feedSlice, useFeedSlice } from '../connection.ts'
import { useSignedIn } from '../auth/session.ts'
import { networkRows } from '../dashboard/tiles.ts'
import { NETWORKS_FIELDS } from '../dashboard/fields.ts'
import { t } from '../i18n/index.ts'
import LinkControl from '../links/LinkControl.tsx'
import type { Route } from '../routes.ts'
import StatusChip from '../tiles/StatusChip.tsx'
import '../links/links.css'

const NETWORKS = feedSlice(...NETWORKS_FIELDS)

export default function Networks({ route }: { route: Route }) {
  const feed = useFeedSlice(NETWORKS)
  const signedIn = useSignedIn()
  const s = feed.snapshot
  const rows = networkRows(s)
  const dmrOn = s?.modes?.DMR?.enabled ?? true
  const ysfOn = s?.modes?.YSF?.enabled ?? true
  const section = (mode: 'dmr' | 'ysf', on: boolean) => {
    const title = mode === 'dmr' ? t('networks.dmrTitle') : t('networks.ysfTitle')
    const mine = rows.filter((r) => (mode === 'dmr' ? r.id.startsWith('dmr') : r.id === 'ysf'))
    return (
      <section className="card networks-mode" aria-labelledby={`networks-${mode}`} data-testid={`networks-${mode}`}>
        <h2 id={`networks-${mode}`}>{title}</h2>
        {!on ? (
          <p className="empty">{t('networks.off', { mode: title })}</p>
        ) : (
          <>
            <dl className="status-list">
              {mine.map((r) => (
                <div className="status-row" key={r.id}>
                  <dt>
                    <bdi>{r.label}</bdi>
                  </dt>
                  <dd data-testid={`networks-row-${r.id}`}>
                    <StatusChip tone={r.status.tone} text={r.status.text} />
                    {r.status.detail && <bdi className="detail">{r.status.detail}</bdi>}
                  </dd>
                </div>
              ))}
            </dl>
            <LinkControl mode={mode} />
          </>
        )}
      </section>
    )
  }
  return (
    <section className="page networks-page" aria-labelledby="page-title" data-testid="page-networks">
      <h1 id="page-title" tabIndex={-1}>
        {route.title}
      </h1>
      <p className="page-summary">{route.summary}</p>
      {!signedIn && <p className="detail">{t('links.signIn')}</p>}
      {section('ysf', ysfOn)}
      {section('dmr', dmrOn)}
    </section>
  )
}
