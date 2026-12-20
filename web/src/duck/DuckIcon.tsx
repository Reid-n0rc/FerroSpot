// The rusty duck: a rubber-duck antenna (the stubby whip of a handheld,
// no radio): a black-rust rubber whip with rust ribs on its SMA base, and a
// tiny bill at the tip.
// Outlined in currentColor, so it stands out on both themes and, in forced
// colours, takes the system's button text colour.

export default function DuckIcon() {
  return (
    <svg viewBox="-8 0 40 40" width="40" height="40" aria-hidden="true" focusable="false">
      <g stroke="currentColor" strokeWidth="1" strokeLinejoin="round">
        <path d="M6 33h12v6H6z" fill="#8c5a2b" />
        <path d="M10 33v6M14 33v6" />
        <path d="M7.5 28h9v5h-9z" fill="#5a2a12" />
        <path d="M8 28 9 15a3 3 0 0 1 6 0l1 13z" fill="#3b1d10" />
        <path d="M14.6 12.6 21.5 14.6 14.8 16.6z" fill="#f08a24" />
        <path d="M8.7 20h6.6M8.4 24h7.2" stroke="#c2571a" strokeWidth="1.4" />
      </g>
      <circle cx="11.6" cy="14" r="1" fill="#f5e1c8" />
    </svg>
  )
}
