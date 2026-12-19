/**
 * Puts focus on the first of these elements that is on the page and can take it, once the page
 * has caught up with a change. For buttons that move or remove the thing they sit on: the button
 * pressed is gone or disabled, so focus would fall to the page and send a keyboard user back to
 * the top (WCAG 2.4.3, Robin, #182). Returns whether anything took focus.
 */
export async function focusFirst(...ids: (string | undefined | null)[]): Promise<boolean> {
  await nextTick()
  for (const id of ids) {
    if (!id) continue
    const el = document.getElementById(id)
    if (!el || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true')
      continue
    el.focus()
    if (document.activeElement === el) return true
  }
  return false
}

/**
 * After moving to another page in the browser: puts focus on the new page's heading, so a screen
 * reader reads where the person now is and the next Tab starts in the page (WCAG 2.4.3, Robin,
 * #372). The heading is made focusable from script only (tabindex -1), and focus.css draws no
 * ring for that. With no heading, focus goes to main. A page that has already put focus somewhere
 * inside itself keeps it. Used by the admin layout and, for the other pages, route-focus.client.ts.
 */
export function focusPage() {
  const main = document.getElementById('main')
  if (!main || main.contains(document.activeElement)) return
  const heading = main.querySelector<HTMLElement>('h1')
  if (heading && !heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
  ;(heading ?? main).focus({ preventScroll: true })
}
