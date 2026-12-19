// Accessible-name check over Playwright's ARIA snapshot (decision 54): every
// control, link, field, dialog, image and landmark the browser exposes needs
// a name, and not a generic one. Pure, unit tested in names.test.ts; the
// browser side is in a11y.e2e.ts.

/** Roles whose elements must have a name to be usable with a screen reader. */
export const NAMED_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'tab',
  'tablist',
  'menu',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'dialog',
  'alertdialog',
  'navigation',
  'img',
])

/** Names that say nothing about what the element does. */
const GENERIC = /^(button|link|icon|image|img|graphic|svg|click( here)?|here|more|menu|x|×|\.{3}|…)$/i

export interface Unnamed {
  role: string
  name: string
  /** The snapshot line, for the report. */
  line: string
}

/** `- role "name" [attrs]: text` → role and name (empty when unnamed). */
function parse(line: string): { role: string; name: string } | undefined {
  const m = /^\s*- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?(?=$|[\s:[])/.exec(line)
  if (!m) return undefined
  return { role: m[1]!, name: (m[2] ?? '').replace(/\\(.)/g, '$1').trim() }
}

/** Every element of a named role in an ARIA snapshot (`locator.ariaSnapshot()`)
 * whose name is empty or generic. */
export function unnamed(snapshot: string): Unnamed[] {
  const out: Unnamed[] = []
  for (const line of snapshot.split('\n')) {
    const p = parse(line)
    if (!p || !NAMED_ROLES.has(p.role)) continue
    if (p.name === '' || GENERIC.test(p.name)) out.push({ ...p, line: line.trim() })
  }
  return out
}
