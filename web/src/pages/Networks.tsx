// Networks (#241, docs/ux.md → Networks): each mode's links now, from the
// live stream, and the link control: what each mode is linked to for
// everyone (#509), and for someone signed in link and unlink a YSF reflector
// or FCS room, switch a DMR talkgroup. The parrot test shows to everyone.
// M17 (#275) shows its reflector, read only, while the hotspot runs it. An
// M17 radio (SX1255) can run nothing else, so it shows only the M17 section.
import { feedSlice, useFeedSlice } from '../connection.ts'
import { networkRows } from '../dashboard/tiles.ts'
import { m17On, m17Radio } from '../status.ts'
import { NETWORKS_FIELDS } from '../dashboard/fields.ts'
import { t } from '../i18n/index.ts'
import LinkControl from '../links/LinkControl.tsx'
import type { Route } from '../routes.ts'
import StatusChip from '../tiles/StatusChip.tsx'
import '../links/links.css'

const NETWORKS = feedSlice(...NETWORKS_FIELDS)

export default function Networks({ route }: { route: Route }) {
  const feed = useFeedSlice(NETWORKS)
  const s = feed.snapshot
  const rows = networkRows(s)
  const dmrOn = s?.modes?.DMR?.enabled ?? true
  const ysfOn = s?.modes?.YSF?.enabled ?? true
  const m17Only = m17Radio(s)
  const m17 = s && m17On(s) ? rows.filter((r) => r.id === 'm17') : []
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
      {(m17Only || m17.length > 0) && (
        <section className="card networks-mode" aria-labelledby="networks-m17" data-testid="networks-m17">
          <h2 id="networks-m17">{t('networks.m17Title')}</h2>
          {m17.length === 0 ? (
            <p className="empty">{t('networks.off', { mode: t('networks.m17Title') })}</p>
          ) : (
            <dl className="status-list">
              {m17.map((r) => (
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
          )}
        </section>
      )}
      {!m17Only && section('ysf', ysfOn)}
      {!m17Only && section('dmr', dmrOn)}
    </section>
  )
}
