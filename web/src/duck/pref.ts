// Whether this browser shows the duck (docs/ux.md "Easter eggs"): Display
// settings → "Show the duck" (on by default), `?duck=0`/`?duck=1` in the URL
// for kiosks, and always off under automation (`navigator.webdriver`: the UX
// suite, screenshots), so their pages and axe runs stay the same every time.
// Tests turn it on with the `__ferrospotDuck` hook.
import { createPref } from '../prefs/store.ts'
import type { Timing } from './schedule.ts'

export const DUCK_KEY = 'ferrospot.duck'

/** Stored only when turned off. */
export const duckPref = createPref<boolean>({
  key: DUCK_KEY,
  parse: (stored) => stored !== 'off',
  serialize: (on) => (on ? null : 'off'),
})

/** The test hook: `window.__ferrospotDuck = { force: true, timing }` before
 * the app loads (e2e/duck.e2e.ts). */
export interface DuckHook {
  force?: boolean
  timing?: Partial<Timing>
}

declare global {
  interface Window {
    __ferrospotDuck?: DuckHook
  }
}

export interface DuckEnv {
  search: string
  webdriver: boolean
  hook?: DuckHook
}

export const duckEnv = (): DuckEnv => ({
  search: window.location.search,
  webdriver: navigator.webdriver === true || import.meta.env.MODE === 'test',
  hook: window.__ferrospotDuck,
})

/** `?duck=now`: the first visit after a second and short gaps, to show
 * someone the duck without waiting minutes. */
export const NOW: Partial<Timing> = { first: 1_000, gap: [10_000, 30_000] }

const param = (search: string) => new URLSearchParams(search).get('duck')

/** The duck shows: forced by the hook or `?duck=now` (asked for by name,
 * so even under automation), else never under automation, else the URL
 * switch, else the setting. */
export function duckWanted(setting: boolean, env: DuckEnv): boolean {
  const q = param(env.search)
  if (env.hook?.force || q === 'now') return true
  if (env.webdriver) return false
  if (q === '0' || q === 'off') return false
  if (q === '1' || q === 'on') return true
  return setting
}

/** Timing overrides for this page: the hook's, `?duck=now`'s, or none. */
export function duckTiming(env: DuckEnv): Partial<Timing> {
  return env.hook?.timing ?? (param(env.search) === 'now' ? NOW : {})
}
