import { Fragment, type ReactNode } from 'react'
import { t, type MessageKey } from './index.ts'
import type { Messages } from './keys.gen.ts'

const MARK = '\u0001'

/** t() for a sentence with elements in it (`<code>`, links): each element
 * parameter lands where the translation puts it, so translators can reorder
 * the words around it. Strings and numbers are formatted as in t(). */
export function tRich<K extends MessageKey>(key: K, params: { [P in keyof Messages[K]]: ReactNode }): ReactNode[] {
  const nodes: ReactNode[] = []
  const flat: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(params as Record<string, ReactNode>)) {
    if (typeof value === 'string' || typeof value === 'number') flat[name] = value
    else flat[name] = `${MARK}${nodes.push(value) - 1}${MARK}`
  }
  const text = (t as (k: MessageKey, p: object) => string)(key, flat)
  return text.split(MARK).map((s, i) => <Fragment key={i}>{i % 2 ? nodes[Number(s)] : s}</Fragment>)
}
