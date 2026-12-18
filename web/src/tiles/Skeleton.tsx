/** Grey placeholder lines while a tile's data loads. Hidden from screen
 * readers, which hear "Loading…" instead. */
export default function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton" data-testid="skeleton">
      <span className="visually-hidden">Loading…</span>
      <div aria-hidden="true">
        {Array.from({ length: Math.max(1, lines) }, (_, i) => (
          <span key={i} className="skeleton-line" />
        ))}
      </div>
    </div>
  )
}
