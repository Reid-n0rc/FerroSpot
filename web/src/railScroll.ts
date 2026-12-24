/** Marks a rail taller than the screen (`data-scroll`), which then scrolls by
 * itself (#713): a phone held sideways keeps Settings, About and Sign out in
 * reach. Only then, as scrolling clips the tooltips beside the rail. */
export function markScroll(el: HTMLElement): void {
  const over = el.scrollHeight > el.clientHeight + 1
  if (over !== el.hasAttribute('data-scroll')) el.toggleAttribute('data-scroll', over)
}
