// The language list, made at build time from src/i18n/*.json by
// tools/i18n.ts (`catalogues()`), with each translation's coverage.
declare module 'virtual:ferrospot/languages' {
  export interface LanguageInfo {
    /** The catalogue's language tag (its file name): `de`, `pt-BR`. */
    code: string
    /** In its own language: `Deutsch`. */
    name: string
    /** Whole percent of English's messages it translates (English: 100). */
    coverage: number
  }
  /** English first, then every translation by code. */
  export const LANGUAGES: readonly LanguageInfo[]
  /** Loads a translation's messages (its own chunk), by code. */
  export const LOADERS: Readonly<Record<string, () => Promise<{ default: Readonly<Record<string, string>> }>>>
}
