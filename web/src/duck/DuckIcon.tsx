// The rusty duck: a rubber-duck antenna (the stubby whip of a handheld,
// no radio): a rust rubber whip with bright ribs on its SMA base, and a
// tiny bill at the tip. A vector drawing that fills its button, so it stays
// crisp at every size and pixel density (#369).
// Outlined in currentColor, so it stands out on both themes and, in forced
// colours, takes the system's button text colour; the whip's rust also
// keeps 3:1 against the page on its own (DuckIcon.test.tsx). A soft shadow
// lifts it off the page (none in forced colours).

/** The whip's rust, the shape that has to stand out. */
export const WHIP = '#c2571a'

export default function DuckIcon() {
  return (
    <svg className="duck-icon" viewBox="-8 0 40 40" width="100%" height="100%" aria-hidden="true" focusable="false">
      <g stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">
        <path d="M6 33h12v6H6z" fill="#8c5a2b" />
        <path d="M10 33v6M14 33v6" />
        <path d="M7.5 28h9v5h-9z" fill="#6b2e10" />
        <path data-part="whip" d="M8 28 9 15a3 3 0 0 1 6 0l1 13z" fill={WHIP} />
        <path d="M14.6 12.6 21.5 14.6 14.8 16.6z" fill="#f5a03a" />
        <path d="M8.7 20h6.6M8.4 24h7.2" stroke="#ffd2a1" strokeWidth="1.4" />
      </g>
      <circle cx="11.6" cy="14" r="1.1" fill="#1d0c04" />
    </svg>
  )
}
