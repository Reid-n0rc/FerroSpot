// FerroSpot brand marks as inline SVG (no network, CSP-safe, theme-aware).
// Ink follows `color` (currentColor); the rust parts use --brand-rust.
// Small mark: under 64 px (sidebar, sign-in card). Large mark: 64 px and up.

type Props = { size?: number; className?: string; title?: string }

export function BrandIcon({ size = 32, className, title }: Props) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="3.75 1.7 59.3 59.3"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path fill="currentColor" d="M22 20H22A8 8 0 0 1 30 28V43A8 8 0 0 1 22 51H22A8 8 0 0 1 14 43V28A8 8 0 0 1 22 20ZM10.5 50H33.5L36.5 55.5L33.5 61H10.5L7.5 55.5Z" /><path fillRule="evenodd" fill="currentColor" d="M10 16A12 12 0 1 0 34 16A12 12 0 1 0 10 16ZM23.7 12.5A2.8 2.8 0 1 0 29.3 12.5A2.8 2.8 0 1 0 23.7 12.5Z" /><path fill="var(--brand-rust, #C8501E)" d="M14 30.5h16v4.5h-16zM14 39.5h16v4.5h-16zM33 10L46 16L33 22Z" /><path fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" d="M47.1 8.9A10 10 0 0 1 47.1 23.1M52 4A17 17 0 0 1 52 28" />
    </svg>
  )
}

export function BrandMark({ size = 96, className, title }: Props) {
  return (
    <svg
      className={className}
      width={(size * 0.5391).toFixed(1)}
      height={size}
      viewBox="17.3 -0.2 33.1 61.4"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path fillRule="evenodd" fill="currentColor" d="M26 30H40A4 4 0 0 1 44 34V56A4 4 0 0 1 40 60H26A4 4 0 0 1 22 56V34A4 4 0 0 1 26 30ZM26.5 34H39.5A1.5 1.5 0 0 1 41 35.5V41.0A1.5 1.5 0 0 1 39.5 42.5H26.5A1.5 1.5 0 0 1 25 41.0V35.5A1.5 1.5 0 0 1 26.5 34ZM26.5 47H39.5A1 1 0 0 1 40.5 48V48A1 1 0 0 1 39.5 49H26.5A1 1 0 0 1 25.5 48V48A1 1 0 0 1 26.5 47ZM26.5 51H39.5A1 1 0 0 1 40.5 52V52A1 1 0 0 1 39.5 53H26.5A1 1 0 0 1 25.5 52V52A1 1 0 0 1 26.5 51ZM26.5 55H39.5A1 1 0 0 1 40.5 56V56A1 1 0 0 1 39.5 57H26.5A1 1 0 0 1 25.5 56V56A1 1 0 0 1 26.5 55Z" /><path fill="currentColor" d="M20.0 38H20.5A1.5 1.5 0 0 1 22.0 39.5V46.5A1.5 1.5 0 0 1 20.5 48H20.0A1.5 1.5 0 0 1 18.5 46.5V39.5A1.5 1.5 0 0 1 20.0 38ZM38 26H40A1 1 0 0 1 41 27V29.5A1 1 0 0 1 40 30.5H38A1 1 0 0 1 37 29.5V27A1 1 0 0 1 38 26ZM27 26.5H31A1 1 0 0 1 32 27.5V29.5A1 1 0 0 1 31 30.5H27A1 1 0 0 1 26 29.5V27.5A1 1 0 0 1 27 26.5ZM29 12H29A3 3 0 0 1 32 15V25A3 3 0 0 1 29 28H29A3 3 0 0 1 26 25V15A3 3 0 0 1 29 12Z" /><path fillRule="evenodd" fill="currentColor" d="M23 10A6 6 0 1 0 35 10A6 6 0 1 0 23 10ZM30.1 8.5A1.4 1.4 0 1 0 32.9 8.5A1.4 1.4 0 1 0 30.1 8.5Z" /><path fill="var(--brand-rust, #C8501E)" d="M26 16.5h6v2h-6zM26 21h6v2h-6zM34.5 7L41 10L34.5 13Z" /><path fill="none" stroke="var(--brand-rust, #C8501E)" strokeWidth="1.7" strokeLinecap="round" d="M27 38.5q2.25 -3.5 4.5 0t4.5 0t4.5 0" /><path fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" d="M41.2 5.8A6 6 0 0 1 41.2 14.2M44.8 2.2A11 11 0 0 1 44.8 17.8" />
    </svg>
  )
}
