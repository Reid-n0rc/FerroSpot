// Puts the chosen language on screen (docs/i18n.md "Choosing the language").
// After the first render, and whenever the choice in Display settings
// changes, it loads that language's catalogue (language.ts); English shows
// meanwhile. Text from t() doesn't re-render by itself, so a new locale
// remounts the app below (`children(locale)` keys it): every card and memo
// draws again in the new language.
import { useEffect, useState, type ReactNode } from 'react'
import { usePref } from '../prefs/store.ts'
import { browserLanguages, chooseLocale, languagePref, switchLocale } from './language.ts'
import { useLocale } from './locale.ts'
import { takeFocusTarget } from './keepFocus.ts'

export default function LocaleRoot({ children }: { children: (locale: string) => ReactNode }) {
  const locale = useLocale()
  const [saved] = usePref(languagePref)
  const [settled, setSettled] = useState(0)
  useEffect(() => {
    let live = true
    void switchLocale(chooseLocale({ saved, browser: browserLanguages() })).then(() => {
      if (live) setSettled((n) => n + 1)
    })
    return () => {
      live = false
    }
  }, [saved])
  // Once the switch has settled: this effect runs after the children's
  // (their own first focus), and the frame after the redraw has landed.
  useEffect(() => {
    if (settled === 0) return
    const frame = requestAnimationFrame(() => {
      const id = takeFocusTarget()
      if (id) document.getElementById(id)?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [settled])
  return children(locale)
}
