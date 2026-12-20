// t(): every user-facing text (decision 55, docs/i18n.md). Keys and their
// parameters are typed from en.json (keys.gen.ts, `npm run i18n`), so an
// unknown key or a missing parameter fails typecheck.
import en from './en.json'
import { parse, render, type Part } from './icu.ts'
import type { Messages } from './keys.gen.ts'
import { getLocale, getMessages } from './locale.ts'

export type MessageKey = keyof Messages
type Args<K extends MessageKey> = keyof Messages[K] extends never ? [] : [params: Messages[K]]

/** The bundled English, without the translator notes (stripped at build
 * time by tools/i18n.ts). */
const EN = en as unknown as Readonly<Record<string, string>>

const parsed = new Map<string, Part[]>()

function format(message: string, params: object, locale: string): string {
  let parts = parsed.get(message)
  if (!parts) parsed.set(message, (parts = parse(message)))
  return render(parts, params as Record<string, string | number>, locale)
}

/** The message for `key` in the active language, falling back to English
 * per key (when it is missing, empty or blank, which is how a catalogue
 * holds an untranslated message, and when it is malformed), never to the
 * key itself. */
export function t<K extends MessageKey>(key: K, ...[params]: Args<K>): string {
  const own = getMessages()[key]
  if (own !== undefined && own.trim() !== '') {
    try {
      return format(own, params ?? {}, getLocale())
    } catch {
      // A broken translation: show the English instead.
    }
  }
  const source = EN[key]
  return source === undefined ? '' : format(source, params ?? {}, 'en')
}
