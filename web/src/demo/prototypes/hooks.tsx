// Hooks and types shared by the demo prototypes.
import { useState, type ReactNode } from 'react'
import Icon from '../../icons.tsx'

/** "Demo: nothing was saved", shown after any save-like action. */
export function useDemoNotice(): [ReactNode, (what?: string) => void] {
  const [msg, setMsg] = useState<string | null>(null)
  const notice = (
    <p className="proto-notice" role="status">
      {msg && (
        <>
          <Icon name="action" />
          {msg}
        </>
      )}
    </p>
  )
  return [notice, (what = 'Saved') => setMsg(`${what}: demo only, nothing was saved.`)]
}

export type Field =
  | { kind: 'text' | 'number'; label: string; value: string; hint?: string; mono?: boolean; unit?: string }
  | { kind: 'secret'; label: string; value: string; hint?: string }
  | { kind: 'select'; label: string; value: string; options: string[]; hint?: string }
  | { kind: 'toggle'; label: string; value: boolean; hint?: string; mode?: string }
  | { kind: 'textarea'; label: string; value: string; hint?: string }


/** A list cut into pages of `size` with Newer/Older controls: no endless scroll. */
export function usePages<T>(items: readonly T[], size = 20) {
  const [page, setPage] = useState(0)
  const count = Math.max(1, Math.ceil(items.length / size))
  const p = Math.min(page, count - 1)
  const controls = (
    <div className="proto-pages">
      <button type="button" className="button" disabled={p === 0} onClick={() => setPage(p - 1)}>
        Newer
      </button>
      <span className="detail">
        Page {p + 1} of {count}
      </span>
      <button type="button" className="button" disabled={p === count - 1} onClick={() => setPage(p + 1)}>
        Older
      </button>
    </div>
  )
  return { items: items.slice(p * size, p * size + size), controls, page: p }
}
