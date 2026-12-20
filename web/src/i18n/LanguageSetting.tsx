// The language picker in Display settings (docs/i18n.md, decision 75): this
// browser's choice, or Automatic (the browser's languages, when FerroSpot is
// well translated into one). Every catalogue in the build is listed in its
// own language with how much of it is translated, so translators can preview
// partial work.
import { useEffect, useId } from 'react'
import { usePref } from '../prefs/store.ts'
import { t } from './index.ts'
import { tRich } from './rich.tsx'
import { AUTO_COVERAGE, LANGUAGES, languagePref, type LanguageChoice, type LanguageInfo } from './language.ts'
import { getLocale } from './locale.ts'

/** Picking a language remounts the app (LocaleRoot), the sheet included;
 * focus goes back to the picked choice if that happens soon after. */
let refocus: { code: LanguageChoice; at: number } | undefined
const REFOCUS_MS = 10_000
const remember = (code: LanguageChoice) => {
  refocus = { code, at: Date.now() }
}
/** The choice to focus on mounting, if it was picked just now. */
const pendingRefocus = (): LanguageChoice | undefined =>
  refocus && Date.now() - refocus.at <= REFOCUS_MS ? refocus.code : undefined
/** Focus `code`'s radio button, once. */
const refocusOn = (code: LanguageChoice) => {
  refocus = undefined
  document.querySelector<HTMLInputElement>(`[data-testid="language-${code}"]`)?.focus()
}

const percent = (coverage: number) =>
  new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(coverage / 100)

export default function LanguageSetting({ languages = LANGUAGES }: { languages?: readonly LanguageInfo[] }) {
  const [choice, setChoice] = usePref(languagePref)
  const name = useId()
  const hint = useId()
  useEffect(() => {
    const code = pendingRefocus()
    if (code === undefined) return
    // After the sheet's own first focus (dialog.ts) has run.
    const timer = setTimeout(() => refocusOn(code))
    return () => clearTimeout(timer)
  }, [])
  const pick = (code: LanguageChoice) => {
    remember(code)
    setChoice(code)
  }
  const options: [LanguageChoice, LanguageInfo | undefined][] = [
    ['auto', undefined],
    ...languages.map((l) => [l.code, l] as [string, LanguageInfo]),
  ]
  return (
    <fieldset className="setting" data-testid="set-language" aria-describedby={hint}>
      <legend>{t('display.language.legend')}</legend>
      <div className="setting-choices">
        {options.map(([code, lang]) => (
          <label key={code} className="choice">
            <input
              type="radio"
              name={name}
              value={code}
              checked={choice === code}
              onChange={() => pick(code)}
              data-testid={`language-${code}`}
            />
            {lang ? (
              lang.code === 'en' ? (
                <span lang="en">{lang.name}</span>
              ) : (
                tRich('display.language.option', {
                  name: <span lang={lang.code}>{lang.name}</span>,
                  percent: percent(lang.coverage),
                })
              )
            ) : (
              t('display.language.auto')
            )}
          </label>
        ))}
      </div>
      <p className="detail" id={hint}>
        {t('display.language.hint', { threshold: percent(AUTO_COVERAGE) })}
      </p>
    </fieldset>
  )
}
