// The *Program your radio* sheet (#439): its own chunk, loaded when it opens
// (ProgramRadioButton.tsx), so the dashboard's first paint doesn't carry it.
import { useId } from 'react'
import { feedSlice, useFeedSlice } from '../connection.ts'
import { t } from '../i18n/index.ts'
import Sheet from '../Sheet.tsx'
import { PROGRAM_FIELDS, programSections, type ProgramSection } from './program.ts'

const SLICE = feedSlice(...PROGRAM_FIELDS)

function Section({ section }: { section: ProgramSection }) {
  const heading = useId()
  return (
    <section aria-labelledby={heading} data-testid={`program-${section.id}`}>
      <h3 id={heading}>{section.title}</h3>
      {section.facts.length > 0 && (
        <dl className="facts">
          {section.facts.map((f) => (
            <div key={f.id} className="fact" data-fact={f.id} data-wide={f.wide || undefined}>
              <dt>{f.label}</dt>
              <dd data-testid={`program-fact-${f.id}`}>
                <bdi className={f.mono ? 'mono' : undefined} translate={f.mono ? 'no' : undefined}>
                  {f.value}
                </bdi>
                {f.detail && <bdi className="detail">{f.detail}</bdi>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {section.note && <p className="detail">{section.note}</p>}
    </section>
  )
}

/** Everything a radio needs for this hotspot. `onClose` must be stable. */
export default function ProgramRadio({ onClose }: { onClose: () => void }) {
  const feed = useFeedSlice(SLICE)
  const sections = programSections(feed.snapshot)
  return (
    <Sheet title={t('program.title')} onClose={onClose} testId="program-sheet">
      {sections.length === 0 ? (
        <p className="empty">{t('program.empty')}</p>
      ) : (
        sections.map((s) => <Section key={s.id} section={s} />)
      )}
    </Sheet>
  )
}
