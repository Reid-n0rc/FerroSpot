// The large FerroSpot lockup (#259): the radio with the duck whip, the
// wordmark and, in the tagline version, "Digital voice hotspot in one
// container". The artwork is the files in img/brand/svg/, copied unchanged to
// public/brand/ (a test keeps them identical), so they load as static files
// from 'self' and stay out of the JS bundle; the light or dark file follows
// the theme. BRAND.md: the large mark at 64 px and up, never stretched (CSS
// sets one dimension), clear space of a duck head around it (CSS padding).
import { LOCKUP_ALT, LOCKUPS, lockupUrl, PHONE_QUERY } from './brand.ts'
import { useDarkTheme } from './theme.ts'

/** The tagline lockup; with `stack`, the stacked one on phones. */
/** `priority`: the page's largest paint, fetched before other images. */
export default function BrandLockup({
  stack = false,
  priority = false,
  className,
}: {
  stack?: boolean
  priority?: boolean
  className?: string
}) {
  const dark = useDarkTheme()
  return (
    <picture className={className ? `lockup ${className}` : 'lockup'} data-theme-art={dark ? 'dark' : 'light'}>
      {stack && (
        <source
          media={PHONE_QUERY}
          srcSet={lockupUrl('stacked', dark)}
          width={LOCKUPS.stacked.width}
          height={LOCKUPS.stacked.height}
        />
      )}
      <img
        src={lockupUrl('tagline', dark)}
        width={LOCKUPS.tagline.width}
        height={LOCKUPS.tagline.height}
        alt={stack ? 'FerroSpot' : LOCKUP_ALT}
        decoding="async"
        fetchPriority={priority ? 'high' : undefined}
      />
    </picture>
  )
}
