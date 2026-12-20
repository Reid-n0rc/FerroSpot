// The rusty duck: a rubber-duck antenna (the stubby whip of a handheld,
// no radio) with rust ribs on its SMA base, a little patina, and a tiny bill
// at the tip. A vector drawing that fills its button, so it stays crisp at
// every size and pixel density (#369).
// Its colours are theme tokens (tokens.css, --duck-*), so it follows the
// app's theme switch: a dark rust duck on the light theme and a white rusty
// duck on the dark one, its body at least 3:1 against the page and the
// cards (contrast.ts). Forced colours swap the tokens for system colours
// (forced-colors.css). A soft shadow lifts it off the page.

export default function DuckIcon() {
  return (
    <svg className="duck-icon" viewBox="-8 0 40 40" width="100%" height="100%" aria-hidden="true" focusable="false">
      <g stroke="var(--duck-outline)" strokeWidth="1.2" strokeLinejoin="round">
        <path d="M6 33h12v6H6z" fill="var(--duck-accent)" />
        <path d="M10 33v6M14 33v6" />
        <path d="M7.5 28h9v5h-9z" fill="var(--duck-body)" />
        <path data-part="body" d="M8 28 9 15a3 3 0 0 1 6 0l1 13z" fill="var(--duck-body)" />
        <path d="M14.6 12.6 21.5 14.6 14.8 16.6z" fill="var(--duck-bill)" />
        <path d="M8.7 20h6.6M8.4 24h7.2" stroke="var(--duck-accent)" strokeWidth="1.4" />
      </g>
      <g fill="var(--duck-patina)">
        <circle cx="10.4" cy="17.6" r="0.7" />
        <circle cx="13.6" cy="22" r="0.6" />
        <circle cx="10.6" cy="26.2" r="0.6" />
      </g>
      <circle cx="11.6" cy="14" r="1.1" fill="var(--duck-eye)" />
    </svg>
  )
}
