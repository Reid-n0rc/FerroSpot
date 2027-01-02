// A live link change the hotspot made but couldn't save as the startup link
// (#934): the stream's `apply` event with reason `link_not_kept`, sent once
// m17-gateway reported the change made and the save after it failed. The
// panel that asked for that change says so.

import { createStore } from '../store.ts'

/** The change that wasn't kept: a reflector and module, or `null`s for an
 * unlink. `n` counts them, so the same change told twice is seen twice. */
export type NotKept = { mode: string; reflector: string | null; module: string | null; n: number }

export const linkNotKept = createStore<NotKept | undefined>(undefined)

let told = 0

/** Record a change the stream says wasn't kept. */
export function setLinkNotKept(change: Omit<NotKept, 'n'>): void {
  told += 1
  linkNotKept.set({ ...change, n: told })
}

const text = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' ? v : undefined)

/** The change an `apply` event says wasn't kept, or `undefined` for any
 * other apply (or data that doesn't read as one). */
export function decodeNotKept(data: unknown): Omit<NotKept, 'n'> | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const d = data as Record<string, unknown>
  if (d.reason !== 'link_not_kept' || typeof d.mode !== 'string') return undefined
  const reflector = text(d.reflector)
  const module = text(d.module)
  if (reflector === undefined || module === undefined) return undefined
  return { mode: d.mode, reflector, module }
}
