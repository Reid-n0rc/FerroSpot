// The active locale (decision 55, docs/i18n.md): which language the UI is in,
// set on <html lang dir>. Phase A picks it from the browser, else English;
// the language picker and per-user setting come in phase B (#308). A tiny
// external store, so components that format for the locale can subscribe.
import { useSyncExternalStore } from 'react'

/** Languages with a catalogue in the build. English is the source. */
export const LANGUAGES: readonly string[] = ['en']

export type Catalogue = Readonly<Record<string, string>>

/** Scripts written right to left, by language subtag. */
const RTL = /^(ar|arc|ckb|dv|fa|he|iw|ks|ps|sd|ug|ur|yi)(-|$)/i

export const direction = (locale: string): 'ltr' | 'rtl' => (RTL.test(locale) ? 'rtl' : 'ltr')

/** The first of the browser's languages we have a catalogue for, keeping its
 * region (`en-GB` formats dates the British way), else `en`. A language we
 * can't show isn't used even for formats: the page text would be English
 * under a foreign `lang`, and screen readers would read it wrongly. */
export function pickLocale(wanted: readonly string[], have: readonly string[] = LANGUAGES): string {
  for (const tag of wanted) {
    try {
      const canonical = Intl.getCanonicalLocales(tag)[0]!
      if (have.includes(new Intl.Locale(canonical).language)) return canonical
    } catch {
      // Not a language tag: try the next one.
    }
  }
  return 'en'
}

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

/** At start-up: the browser's languages, else English. */
export function initLocale(): void {
  setLocale(pickLocale(navigator.languages ?? [navigator.language]))
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** The active locale, re-rendering the component when it changes. */
export const useLocale = () => useSyncExternalStore(subscribe, getLocale)
