// Loading a module builds no Intl object (#800). The first Intl.NumberFormat,
// DateTimeFormat, PluralRules or ListFormat a page builds loads its locale
// data, tens of milliseconds each on a low-end phone (i18n/warm.ts). One built
// at a module's top level is built while the app's bundle is evaluated, in
// the first load's longest task, on every page: `const F = new
// Intl.NumberFormat(…)` in a module the dashboard imports put that task over
// its budget (BUDGETS.load.longTaskMs, e2e/budgets.ts). Build them at first
// use instead (format.ts's `cached`, i18n/icu.ts's `intl`).
import { afterEach, expect, it, vi } from 'vitest'

/** Every constructor of `Intl` that makes a formatter or a helper object. */
const KINDS = Object.getOwnPropertyNames(Intl).filter(
  (k) => typeof (Intl as unknown as Record<string, unknown>)[k] === 'function' && /^[A-Z]/.test(k),
) as (keyof typeof Intl)[]

// Every module of the app but the entry point, which starts the app when it
// loads (the formatters it warms are built in later tasks, i18n/warm.test.ts).
const MODULES = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./**/*.d.ts', '!./main.tsx', '!./test-setup.ts'])

afterEach(() => {
  vi.restoreAllMocks()
})

it('covers the app and the constructors that matter', () => {
  expect(Object.keys(MODULES).length).toBeGreaterThan(100)
  expect(MODULES).toHaveProperty(['./ber.ts'])
  expect(KINDS).toEqual(expect.arrayContaining(['NumberFormat', 'DateTimeFormat', 'PluralRules', 'ListFormat', 'Collator']))
})

it('no module builds an Intl object when it loads', async () => {
  // Load each module afresh, with what it imports.
  vi.resetModules()
  const built: string[] = []
  for (const kind of KINDS) {
    const real = Intl[kind] as unknown as new (...args: unknown[]) => object
    vi.spyOn(Intl, kind as 'NumberFormat').mockImplementation(function (...args: unknown[]) {
      // Where it was built: the first line of the stack in the app's source.
      const at = new Error().stack?.split('\n').find((l) => l.includes('/src/') && !l.includes('moduleLoad.test'))
      built.push(`Intl.${kind} ${at?.trim() ?? '(unknown place)'}`)
      return new real(...args)
    } as never)
  }
  for (const load of Object.values(MODULES)) await load()
  expect(built).toEqual([])
}, 60_000)
