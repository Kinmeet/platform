/**
 * Asks before someone leaves a page holding answers they typed but haven't sent (APP-17, #216).
 * The answers live only in the page's memory, so leaving loses them.
 *
 * - Closing the tab, reloading, or going to another site: the browser asks its own question
 *   (`beforeunload`). Browsers choose that wording themselves.
 * - Following a link within the site: we ask, in the site's language.
 *
 * `shouldWarn` is read at the moment of leaving, so it can follow answers as they change.
 */
export function useLeaveWarning(shouldWarn: () => boolean) {
  const { t } = useI18n()
  const allowed = useLeaveAllowed()
  const warns = () => shouldWarn() && !allowed.value

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (warns()) event.preventDefault()
  }
  onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', onBeforeUnload)
    allowed.value = false
  })

  onBeforeRouteLeave(() => {
    if (!warns()) return
    if (!window.confirm(t('forms.fill.leave_warning'))) return false
    // They chose to leave. A link off a form page loads a new document (#20), and that must not
    // ask them a second time.
    allowed.value = true
  })
}

/**
 * True once leaving needs no question: someone already said yes, or followed a link whose own
 * words say the answers won't be kept, such as the application's Leave link.
 */
export const useLeaveAllowed = () => useState<boolean>('form-leave-allowed', () => false)

/**
 * For a link that already says the answers won't be kept: following it asks nothing. A click
 * that opens the link in a new tab or window leaves this page as it is, so it still warns later.
 */
export function allowLeaving(event: MouseEvent) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  useLeaveAllowed().value = true
}
