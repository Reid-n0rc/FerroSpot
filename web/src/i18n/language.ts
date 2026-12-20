// Which language the UI is in, and loading its catalogue (docs/i18n.md
// "Choosing the language", decision 75). In order: the account's choice
// (per-user settings, #296: not yet), this browser's choice in Display
// settings, the browser's languages, the station default (not yet), English.
// The browser's languages only pick a translation that is at least
// AUTO_COVERAGE % done; a less complete one is used only when picked.
// English is bundled; a translation is its own chunk, loaded after the first
// render (English shows meanwhile), so it costs the first load nothing.
import { LANGUAGES, LOADERS, type LanguageInfo } from 'virtual:ferrospot/languages'
import { reloadOnce } from '../chunk.ts'
import { createPref, type PrefStorage } from '../prefs/store.ts'
import { getLocale, matchLocale, setLocale, type Catalogue } from './locale.ts'

export { LANGUAGES, type LanguageInfo }

/** The browser's languages pick a translation only this complete (%). */
export const AUTO_COVERAGE = 80

/** This browser's choice: `auto`, or a catalogue's code. */
export type LanguageChoice = 'auto' | string

export const LANGUAGE_KEY = 'ferrospot.language'

export const createLanguagePref = (languages: readonly LanguageInfo[] = LANGUAGES, storage?: () => PrefStorage) =>
  createPref<LanguageChoice>({
    key: LANGUAGE_KEY,
    // A language no longer in the build (or a hand-edited value) is `auto`.
    parse: (stored) => (stored !== null && languages.some((l) => l.code === stored) ? stored : 'auto'),
    serialize: (v) => (v === 'auto' ? null : v),
    storage,
  })

export const languagePref = createLanguagePref()

export interface LanguageSources {
  /** The signed-in user's choice (#296), when there is one. */
  account?: string
  /** This browser's choice. */
  saved: LanguageChoice
  /** `navigator.languages`. */
  browser: readonly string[]
  /** The station default (Settings, admin), when there is one. */
  station?: string
}

const languageOf = (tag: string) => new Intl.Locale(tag).language

/** `code` with the region of the first browser language in it (`de` with
 * `de-AT` in the browser formats dates the Austrian way). */
const withRegion = (code: string, browser: readonly string[]) => matchLocale(browser, [code]) ?? code

/** The locale to show, from `sources` in order (see the top). */
export function chooseLocale(sources: LanguageSources, languages: readonly LanguageInfo[] = LANGUAGES): string {
  const have = (code: string | undefined): code is string => !!code && languages.some((l) => l.code === code)
  const picked = [sources.account, sources.saved].find(have)
  if (picked) return withRegion(picked, sources.browser)
  // The browser's languages pick only well-translated catalogues (English is).
  const ready = languages.filter((l) => l.coverage >= AUTO_COVERAGE).map((l) => l.code)
  const auto = matchLocale(sources.browser, ready)
  if (auto) return auto
  return have(sources.station) ? withRegion(sources.station, sources.browser) : 'en'
}

/** The browser's languages, or its one language where the list is missing. */
export const browserLanguages = (): readonly string[] => navigator.languages ?? [navigator.language]

type Loaders = Readonly<Record<string, () => Promise<{ default: Catalogue }>>>

/** The latest switch; an older load that finishes later is dropped. */
let latest = 0

/** Show `tag`: English (and its regions) at once; another language once its
 * chunk has loaded, English until then. A chunk that fails to load reloads
 * the page once (a deploy removed it, chunk.ts); failing again, or without
 * storage, the page stays English. */
export async function switchLocale(tag: string, loaders: Loaders = LOADERS, reload?: () => void): Promise<void> {
  const mine = ++latest
  const code = loaders[tag] ? tag : languageOf(tag)
  const load = loaders[code]
  if (!load) {
    setLocale(tag)
    return
  }
  // English meanwhile, with English's `lang`, so nothing reads it in German.
  if (languageOf(getLocale()) !== languageOf(tag)) setLocale('en')
  try {
    const messages = (await reloadOnce(load, reload)()).default
    if (mine === latest) setLocale(tag, messages)
  } catch (error) {
    console.debug(`FerroSpot: the ${code} catalogue failed to load, staying in English`, error)
  }
}

/** The locale for this browser now. */
export const currentChoice = (): string => chooseLocale({ saved: languagePref.get(), browser: browserLanguages() })

/** At start-up, before the first render: English, or the English region the
 * browser asks for. Another language follows once its chunk loads
 * (`LocaleRoot`). */
export function startLocale(): void {
  const tag = currentChoice()
  setLocale(languageOf(tag) === 'en' ? tag : 'en')
}
