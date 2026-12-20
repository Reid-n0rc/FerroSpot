// Puts the chosen language on screen (docs/i18n.md "Choosing the language").
// After the first render, and whenever the choice in Display settings
// changes, it loads that language's catalogue (language.ts); English shows
// meanwhile. Text from t() doesn't re-render by itself, so a new locale
// remounts the app below (`children(locale)` keys it): every card and memo
// draws again in the new language.
import { useEffect, type ReactNode } from 'react'
import { usePref } from '../prefs/store.ts'
import { browserLanguages, chooseLocale, languagePref, switchLocale } from './language.ts'
import { useLocale } from './locale.ts'

export default function LocaleRoot({ children }: { children: (locale: string) => ReactNode }) {
  const locale = useLocale()
  const [saved] = usePref(languagePref)
  useEffect(() => {
    void switchLocale(chooseLocale({ saved, browser: browserLanguages() }))
  }, [saved])
  return children(locale)
}
