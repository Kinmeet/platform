/**
 * Asks before someone leaves a page holding answers they typed but haven't sent (APP-17, #216).
 * The answers live only in the page's memory, so leaving loses them.
 *
 * - Closing the tab, reloading, or going to another site: the browser asks its own question
 *   (`beforeunload`). Browsers choose that wording themselves.
 * - Following a link within the site: we ask, in the site's language.
 * - A link that reloads this page on purpose, such as a form's language switch, asks in our words
 *   through `askBefore`, so the reload doesn't fall through to the browser's question.
 *
 * `shouldWarn` is read at the moment of leaving, so it can follow answers as they change.
 * Moving between two forms at /f/<slug> keeps the same route record, so it would be a route
 * update rather than a leave; no link does that today.
 */
export function useLeaveWarning(shouldWarn: () => boolean) {
  const { t } = useI18n()
  const allowed = useLeaveAllowed()
  const warns = () => shouldWarn() && !allowed.value

  /** Asks with the text under `key`. True to go on; a yes also stops the reload asking again. */
  const ask = (key: string): boolean => {
    if (!warns()) return true
    if (!window.confirm(t(key))) return false
    allowed.value = true
    return true
  }

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (warns()) event.preventDefault()
  }
  onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', onBeforeUnload)
    allowed.value = false
  })

  // A yes here matters too: a link off a form page loads a new document (#20), and that must not
  // ask a second time.
  onBeforeRouteLeave(() => (ask('forms.fill.leave_warning') ? undefined : false))

  return {
    /** For a click on a link that reloads this page: asks first, and stays when told to. */
    askBefore: (event: MouseEvent, key: string) => {
      if (!ask(key)) event.preventDefault()
    },
  }
}

/**
 * True once leaving needs no question: someone already said yes, or followed a link whose own
 * words say the answers won't be kept, such as the application's Leave link.
 */
export const useLeaveAllowed = () => useState<boolean>('form-leave-allowed', () => false)

/**
 * For a link that already says the answers won't be kept: following it asks nothing. Call in
 * setup; the handler it gives goes on the link's click. A Ctrl, Cmd, Shift or Alt click opens the
 * link in a new tab or window and leaves this page as it is, so the page still warns later.
 */
export function useAllowLeaving() {
  const allowed = useLeaveAllowed()
  return (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    allowed.value = true
  }
}
