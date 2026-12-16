// The passkey re-check on the page that needs it (#377, ADR-0016 "Step-up"). An admin action
// the server refuses with `step_up_required` opens a small modal (`AdminPasskeyCheck`, mounted
// once in app.vue) instead of sending the person to `/passkey/confirm` and back. Once they have
// confirmed, the action is tried again, so they carry on where they were. `/passkey/confirm`
// stays for links and for people without JavaScript.
//
// One question at a time, kept in the browser only. These refs live at module level, which is
// safe only because nothing sets them on the server: `askForPasskey` answers no there, so a
// page drawn on the server always starts with the modal closed and no state is shared between
// requests.
import { refusalOf } from './useFormDraft'

/** The question being asked, if any: settled with true once confirmed, false if cancelled. */
const asking = shallowRef<((confirmed: boolean) => void) | null>(null)

/** How many modals are on the page: none before app.vue has mounted, and in unit tests. */
const modals = shallowRef(0)

/** What had focus when the question was asked, to give it back when the modal closes. */
let returnTo: HTMLElement | null = null

/** True from the answer until the modal has finished closing and given focus back. */
let closing = false

/**
 * True when focus is nowhere, or still in the closing check: either way about to be lost. Focus
 * in another dialog, such as the slide-over the action ran in, was put there by the page (#401).
 */
function focusLost(): boolean {
  const active = document.activeElement
  return !active || active === document.body || active.closest('.passkey-check') !== null
}

/** True while a button or link can't take focus because the page has it busy. */
function busy(element: HTMLElement): boolean {
  return element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true'
}

/** Focuses `element`, only where focus would otherwise be lost: a page's own choice wins. */
function focusIfLost(element: HTMLElement) {
  if (focusLost()) focusOn(element)
}

/** Focuses `element`, letting it take focus from script first if it can't already. */
function focusOn(element: HTMLElement) {
  if (!element.isConnected) return
  if (element.tabIndex < 0 && !element.hasAttribute('tabindex')) element.tabIndex = -1
  element.focus()
}

/** Somewhere sensible on the page when what had focus has gone: its main heading. */
export function passkeyCheckFallback(): HTMLElement | null {
  return document.querySelector<HTMLElement>('main h1') ?? document.querySelector('main')
}

/**
 * Called by the modal once it has closed: gives focus back to what had it when the action
 * started, unless the page has already moved focus somewhere on purpose (WCAG 2.4.3). The modal
 * is opened from script, not from a trigger, so the dialog has nothing of its own to go back to.
 * The pressed button is often still busy (disabled) while its action finishes, so focus waits
 * for it to come back, for up to 10 seconds. If it has gone, focus goes to the page's heading.
 */
export function passkeyCheckClosed() {
  closing = false
  const back = returnTo
  returnTo = null
  if (!focusLost()) return
  if (!back?.isConnected) {
    const fallback = passkeyCheckFallback()
    if (fallback) focusIfLost(fallback)
    return
  }
  if (!busy(back)) return focusIfLost(back)
  const watching = new MutationObserver(() => {
    if (!back.isConnected) {
      watching.disconnect()
      const fallback = passkeyCheckFallback()
      if (fallback) focusIfLost(fallback)
    } else if (!busy(back)) {
      watching.disconnect()
      focusIfLost(back)
    }
  })
  watching.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['disabled', 'aria-disabled'],
  })
  setTimeout(() => watching.disconnect(), 10_000)
}

/**
 * For a page whose control has gone once confirmed: focus goes to `element` instead, once the
 * modal has finished closing (or straight away if it already has, replacing the heading it
 * fell back to).
 */
export function givePasskeyCheckFocusTo(element: HTMLElement) {
  if (closing) returnTo = element
  else focusOn(element)
}

/** The modal says it is on the page; the returned function says it has gone. */
export function registerPasskeyCheck(): () => void {
  modals.value++
  return () => {
    modals.value--
    if (modals.value === 0) settlePasskeyCheck(false)
  }
}

/** Whether the modal is open. */
export const passkeyCheckOpen = computed(() => asking.value !== null)

/**
 * Opens the modal and waits for the answer: true once the person has confirmed with their
 * passkey, false if they closed it or there is no modal on the page. A second ask while one
 * is open waits for the same answer. `from` is what had focus when the action started, to give
 * focus back to once the modal closes; it defaults to what has focus now.
 */
export function askForPasskey(from?: Element | null): Promise<boolean> {
  // With no modal to ask in, the page says the refusal as before, with its own way on.
  if (!import.meta.client || modals.value === 0) return Promise.resolve(false)
  const waiting = asking.value
  if (!waiting) {
    closing = false
    // What had focus when the action started: by now its button may be disabled, which has
    // already sent focus to the body.
    const active = from ?? document.activeElement
    returnTo = active instanceof HTMLElement && active !== document.body ? active : null
  }
  return new Promise((resolve) => {
    asking.value = (confirmed) => {
      waiting?.(confirmed)
      resolve(confirmed)
    }
  })
}

/** Closes the modal with the answer. Only the modal calls this. */
export function settlePasskeyCheck(confirmed: boolean) {
  const settle = asking.value
  if (settle && modals.value > 0) closing = true
  asking.value = null
  settle?.(confirmed)
}

/** True when the refusal asks for the passkey re-check. */
export function needsPasskeyCheck(error: unknown): boolean {
  return refusalOf(error) === 'step_up_required'
}

/**
 * Runs an admin action; if the server asks for the passkey re-check, asks for it in the modal
 * and, once confirmed, runs the action once more. If the person closes the modal, or the second
 * try is refused too, the refusal is thrown as usual, so the page says what happened: the modal
 * never opens twice for one action.
 *
 * Wrap every admin action that can be refused with `step_up_required`, not only those that ask
 * for a fresh passkey: the server decides which do, and a wrapped action that is never refused
 * runs exactly as before.
 */
export async function withPasskeyCheck<T>(run: () => Promise<T>): Promise<T> {
  // Noted before the page disables the pressed button, which would send focus to the body.
  const from = import.meta.client ? document.activeElement : null
  try {
    return await run()
  } catch (error) {
    if (!needsPasskeyCheck(error) || !(await askForPasskey(from))) throw error
    return await run()
  }
}
