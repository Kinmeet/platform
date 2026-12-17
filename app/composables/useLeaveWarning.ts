import { FormsLeaveConfirm } from '#components'

/**
 * Asks before someone leaves a page holding answers they typed but haven't sent (APP-17, #216).
 * The answers live only in the page's memory, so leaving loses them.
 *
 * - Closing the tab, reloading, or going to another site: the browser asks its own question
 *   (`beforeunload`). Browsers choose that wording themselves.
 * - Following a link within the site, the application's Cancel link included: we ask in the
 *   site's own dialog and words (`FormsLeaveConfirm`, #373).
 * - A link that reloads this page on purpose, such as a form's language switch, asks the same way
 *   through `askBefore`, so the reload doesn't fall through to the browser's question.
 *
 * `shouldWarn` is read at the moment of leaving, so it can follow answers as they change.
 * Moving between two forms at /f/<slug> keeps the same route record, so it would be a route
 * update rather than a leave; no link does that today.
 */
export function useLeaveWarning(
  shouldWarn: () => boolean,
  {
    /** `unsaved` asks in the admin's words, about changes not saved yet rather than not sent. */
    leaveKind = 'leave',
  }: { leaveKind?: 'leave' | 'unsaved' } = {},
) {
  const allowed = useLeaveAllowed()
  const warns = () => shouldWarn() && !allowed.value
  const overlay = useOverlay()

  // The question still open, if any. A second leave while it is open (the browser's Back button
  // while the Cancel dialog shows) gets the same answer instead of a second dialog on top.
  let open: Promise<boolean> | undefined

  /** Asks in the dialog. True to go on; a yes also stops the reload asking again. */
  const ask = (kind: 'leave' | 'language' | 'unsaved'): Promise<boolean> => {
    if (!warns()) return Promise.resolve(true)
    open ??= (async () => {
      // A dialog for each question: one created with `destroyOnClose` can't be opened again.
      const dialog = overlay.create(FormsLeaveConfirm, { destroyOnClose: true, props: { kind } })
      const leave = Boolean(await dialog.open())
      if (leave) allowed.value = true
      return leave
    })().finally(() => {
      open = undefined
    })
    return open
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
  onBeforeRouteLeave(async () => ((await ask(leaveKind)) ? undefined : false))

  return {
    /**
     * For a click on a link that reloads this page, such as the language switch: holds the click,
     * asks, and follows the link only on a yes. A click that opens a new tab is left alone.
     */
    askBefore: async (event: MouseEvent, kind: 'leave' | 'language') => {
      if (
        !warns() ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      event.preventDefault()
      const href = (event.currentTarget as HTMLAnchorElement | null)?.href
      if (href && (await ask(kind))) window.location.assign(href)
    },
  }
}

/** True once leaving needs no question: someone already said yes. */
export const useLeaveAllowed = () => useState<boolean>('form-leave-allowed', () => false)
