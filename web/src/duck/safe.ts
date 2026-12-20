// The duck is a garnish: if its chunk can't load (gone after an update,
// refused by the browser) or it fails to draw, it simply doesn't come. One
// debug line goes to the console, nothing shows on the page, and the page
// around it never sees the error (it used to reach the page's error
// boundary and replace the whole page with "This page hit a problem").
import type { ComponentType } from 'react'

let told = false
/** One debug line per page load, however often the duck fails. */
export function quietly(error: unknown) {
  if (told) return
  told = true
  console.debug('FerroSpot: the duck could not load; carrying on without it', error)
}
/** For tests: forget that the failure was logged. */
export const resetDuckLog = () => void (told = false)

const NoDuck = () => null

/** A duck chunk loader that never rejects: a failure loads "no duck". */
export function safeDuck<P>(load: () => Promise<{ default: ComponentType<P> }>) {
  return () =>
    load().catch((error: unknown) => {
      quietly(error)
      return { default: NoDuck as ComponentType<P> }
    })
}
