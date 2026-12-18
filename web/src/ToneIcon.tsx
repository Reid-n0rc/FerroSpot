import type { Tone } from './status.ts'

/** One SVG path per tone, so the status never depends on colour alone. */
const ICON_PATH: Record<Tone, string> = {
  ok: 'M3.5 8.5l3 3 6-7',
  warn: 'M8 3.5v6M8 12.5v.01',
  error: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  pending: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
}

export default function ToneIcon({ tone }: { tone: Tone }) {
  return (
    <svg className="badge-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d={ICON_PATH[tone]}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
