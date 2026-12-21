// The brand lockup files in public/brand/ (#259, BrandLockup.tsx).
import { BASE } from './base.ts'

/** Intrinsic sizes of the lockup files (their `width`/`height`). */
export const LOCKUPS = {
  tagline: { width: 457, height: 120 },
  stacked: { width: 260, height: 228 },
} as const

export type LockupKind = keyof typeof LOCKUPS

/** Phones get the stacked lockup on the sign-in pages (`stack`). */
export const PHONE_QUERY = '(max-width: 599px)'

/** The URL of a lockup file for the light or dark theme. */
export function lockupUrl(kind: LockupKind, dark: boolean, base = BASE): string {
  return `${base}brand/ferrospot-lockup-${kind}${dark ? '-dark' : ''}.svg`
}

export const LOCKUP_ALT = 'FerroSpot: digital voice hotspot in one container'
