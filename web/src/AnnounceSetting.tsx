// The display setting for announcing new calls (#313, announce.ts): one
// checkbox in its own fieldset of the display settings sheet.
import { useId } from 'react'
import { ANNOUNCE_INTERVAL_MS, announcePref } from './announce.ts'
import { t } from './i18n/index.ts'
import { usePref } from './prefs/store.ts'

export default function AnnounceSetting() {
  const [on, setOn] = usePref(announcePref)
  const hint = useId()
  return (
    <fieldset className="setting" data-testid="set-announce">
      <legend>{t('display.announce.legend')}</legend>
      <div className="setting-choices">
        <label className="choice">
          <input
            type="checkbox"
            checked={on}
            onChange={(e) => setOn(e.target.checked)}
            aria-describedby={hint}
            data-testid="announce-calls"
          />
          {t('display.announce.label')}
        </label>
      </div>
      <p className="detail" id={hint}>
        {t('display.announce.hint', { seconds: ANNOUNCE_INTERVAL_MS / 1000 })}
      </p>
    </fieldset>
  )
}
