// The active locale (decision 55, docs/i18n.md): which language the UI is in,
// set on <html lang dir>. A tiny external store, so components that format
// for the locale can subscribe. Which language to use and loading its
// catalogue: language.ts.
import { useSyncExternalStore } from 'react'
import { LANGUAGES as BUILT } from 'virtual:ferrospot/languages'

/** Languages with a catalogue in the build. English is the source. */
export const LANGUAGES: readonly string[] = BUILT.map((l) => l.code)

export type Catalogue = Readonly<Record<string, string>>

/** Scripts written right to left, by language subtag. */
const RTL = /^(ar|arc|ckb|dv|fa|he|iw|ks|ps|sd|ug|ur|yi)(-|$)/i

export const direction = (locale: string): 'ltr' | 'rtl' => (RTL.test(locale) ? 'rtl' : 'ltr')

/** The first of the browser's languages we have a catalogue for, keeping its
 * region (`en-GB` formats dates the British way), else `undefined`. */
export function matchLocale(wanted: readonly string[], have: readonly string[] = LANGUAGES): string | undefined {
  for (const tag of wanted) {
    try {
      const canonical = Intl.getCanonicalLocales(tag)[0]!
      if (have.includes(new Intl.Locale(canonical).language)) return canonical
    } catch {
      // Not a language tag: try the next one.
    }
  }
  return undefined
}

/** matchLocale(), else `en`. A language we can't show isn't used even for
 * formats: the page text would be English under a foreign `lang`, and
 * screen readers would read it wrongly. */
export const pickLocale = (wanted: readonly string[], have: readonly string[] = LANGUAGES): string =>
  matchLocale(wanted, have) ?? 'en'

let locale = 'en'
let messages: Catalogue = {}
const listeners = new Set<() => void>()

/** The active locale, e.g. `en` or `en-GB`. */
export const getLocale = () => locale

/** The active catalogue's own messages (empty for English: t() falls back to
 * the bundled English per key). */
export const getMessages = () => messages

/** Switch the UI language; `catalogue` holds that language's messages. Sets
 * `<html lang dir>` and tells subscribers. */
export function setLocale(next: string, catalogue: Catalogue = {}): void {
  locale = next
  messages = catalogue
  const root = document.documentElement
  root.lang = next
  root.dir = direction(next)
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** The active locale, re-rendering the component when it changes. */
export const useLocale = () => useSyncExternalStore(subscribe, getLocale)
