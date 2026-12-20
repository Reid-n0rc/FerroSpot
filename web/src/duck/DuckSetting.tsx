// Display settings → "Show the duck" (docs/ux.md "Easter eggs").
import { useId } from 'react'
import { t } from '../i18n/index.ts'
import { usePref } from '../prefs/store.ts'
import { duckPref } from './pref.ts'

export default function DuckSetting() {
  const [on, setOn] = usePref(duckPref)
  const hint = useId()
  return (
    <div className="setting">
      <label className="choice">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => setOn(e.target.checked)}
          aria-describedby={hint}
          data-testid="set-duck"
        />
        {t('display.duck.label')}
      </label>
      <p className="detail" id={hint}>
        {t('display.duck.hint')}
      </p>
    </div>
  )
}
