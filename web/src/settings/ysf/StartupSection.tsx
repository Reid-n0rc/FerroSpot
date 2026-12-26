// Settings → Network logins → YSF reflector (#353): the section's own component
// (pages.ts `render`). The picker and its list code load on their own chunk
// (pickerChunk.ts), so the other Settings pages' first paint doesn't carry
// them; until then the heading and label hold the place.
//
// A picker whose chunk is already in (Network logins preloads it) is drawn
// straight away, without suspending (#671). Suspending shows the placeholder,
// and React then holds the picker back for up to 300 ms after it (its
// fallback throttle), while the picker's help line is the page's largest
// paint.
import { Suspense, useState, type ComponentType } from 'react'
import { lazyPage } from '../../chunk.ts'
import { t } from '../../i18n/index.ts'
import { SectionHeading, type SectionProps } from '../Fields.tsx'
import { loadedPicker, loadPicker } from './pickerChunk.ts'

const LazyPicker = lazyPage(loadPicker)

export default function StartupSection(props: SectionProps) {
  const { section } = props
  // Chosen once per mount: swapping the component later would remount the
  // picker and drop what was typed into it.
  const [Picker] = useState<ComponentType<SectionProps>>(() => loadedPicker() ?? LazyPicker)
  return (
    <Suspense
      fallback={
        <section className="cfg-section" aria-label={section.title ? t(section.title) : undefined}>
          {section.title && <SectionHeading>{t(section.title)}</SectionHeading>}
          <p className="detail">{t('settings.ysfPick.loading')}</p>
        </section>
      }
    >
      <Picker {...props} />
    </Suspense>
  )
}
