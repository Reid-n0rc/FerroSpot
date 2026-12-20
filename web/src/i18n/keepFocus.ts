// Focus across a language switch (LocaleRoot): a switch can remount the app
// twice (English meanwhile, then the translation), and each mount's own first
// focus (a sheet's, dialog.ts) would take it from the control that asked.

let target: string | undefined

/** Give focus back to the element with `id` once the language being picked
 * is on screen. */
export function keepFocus(id: string): void {
  target = id
}

/** The id to focus now that a switch has settled, once. */
export function takeFocusTarget(): string | undefined {
  const id = target
  target = undefined
  return id
}
