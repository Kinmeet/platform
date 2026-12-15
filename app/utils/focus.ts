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
