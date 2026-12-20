import type { AnchorHTMLAttributes, MouseEvent } from 'react'
import { navigate } from './location.ts'
import { isPlainLeftClick } from './routes.ts'
import { withBase } from './base.ts'

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }

/** A real link (`href`, so it opens in a new tab and works without script)
 * that navigates in place on a plain click. */
export default function Link({ to, onClick, target, ...rest }: Props) {
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (target === undefined && isPlainLeftClick(e)) {
      e.preventDefault()
      navigate(to)
    }
  }
  return <a {...rest} href={withBase(to)} target={target} onClick={handleClick} />
}
