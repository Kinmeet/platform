// The passkey re-check on the page that needs it (#377, ADR-0016 "Step-up"). An admin action
// the server refuses with `step_up_required` opens a small modal (`AdminPasskeyCheck`, in the
// admin layout) instead of sending the person to `/passkey/confirm` and back. Once they have
// confirmed, the action is tried again, so they carry on where they were. `/passkey/confirm`
// stays for links and for people without JavaScript.
//
// One question at a time, kept in the browser only: the server never sees this state, and a
// page drawn on the server always starts with the modal closed.
import { refusalOf } from './useFormDraft'

/** The question being asked, if any: settled with true once confirmed, false if cancelled. */
const asking = shallowRef<((confirmed: boolean) => void) | null>(null)

/** How many modals are on the page: none on a screen outside the admin layout. */
const modals = shallowRef(0)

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
 * passkey, false if they closed it or there is no modal on the page. A second ask while one is open waits for the same answer.
 */
export function askForPasskey(): Promise<boolean> {
  // With no modal to ask in, the page says the refusal as before, with its own way on.
  if (!import.meta.client || modals.value === 0) return Promise.resolve(false)
  const waiting = asking.value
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
 * try is refused too, the refusal is thrown as usual, so the page says what happened.
 */
export async function withPasskeyCheck<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!needsPasskeyCheck(error) || !(await askForPasskey())) throw error
    return await run()
  }
}
