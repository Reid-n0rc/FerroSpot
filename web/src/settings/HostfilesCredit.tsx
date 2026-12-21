// Host files → where the reflector lists come from (#429): DVRef's credit,
// which its licence (CC BY 4.0) and acceptable use policy ask for
// (decisions 12–14, docs/hostfiles.md), and the generator that builds the
// lists, for anyone who wants to run their own host-file source. Words only:
// the hotspot's source is unchanged (decision 12).
import { useId, type ReactNode } from 'react'
import { t } from '../i18n/index.ts'
import { tRich } from '../i18n/rich.tsx'

/** A link that leaves FerroSpot: new tab, no referrer, said so. */
function Outside({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden"> {t('lookup.newTab')}</span>
    </a>
  )
}

/** A section of the Host files page (`render` in pages.ts); it edits nothing. */
export default function HostfilesCredit() {
  const id = useId()
  return (
    <section className="cfg-section cfg-credit" aria-labelledby={id} data-testid="hostfiles-credit">
      <h2 id={id}>{t('settings.hostfiles.sourceTitle')}</h2>
      <p>
        {tRich('settings.hostfiles.credit', {
          dvref: (
            <Outside href="https://dvref.com/">
              <span translate="no">DVRef</span>
            </Outside>
          ),
          licence: (
            <Outside href="https://creativecommons.org/licenses/by/4.0/">
              <span translate="no">CC BY 4.0</span>
            </Outside>
          ),
        })}
      </p>
      <p className="detail">
        {tRich('settings.hostfiles.aup', {
          aup: <Outside href="https://dvref.com/aup/">{t('settings.hostfiles.aupLink')}</Outside>,
        })}
      </p>
      <p className="detail">
        {tRich('settings.hostfiles.generator', {
          generator: (
            <Outside href="https://github.com/gx1400/dvHostFileGeneration">
              <span translate="no">dvHostFileGeneration</span>
            </Outside>
          ),
        })}
      </p>
    </section>
  )
}
