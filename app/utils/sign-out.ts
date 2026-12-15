import type { InjectionKey } from 'vue'

/** Work a page must finish before its person signs out, such as sending an unsaved change. */
export type BeforeSignOut = () => Promise<void>

/**
 * Provided by the admin layout (#208): a page registers what it must finish before signing out,
 * and gets back a function that removes it again. Pages outside the admin layout get nothing.
 */
export const BEFORE_SIGN_OUT: InjectionKey<(work: BeforeSignOut) => () => void> =
  Symbol('admin.before-sign-out')

/** How long signing out waits for a page's work before it goes ahead anyway (Nadia, #249). */
export const SIGN_OUT_WAIT_MS = 3000

/**
 * Gives each piece of work a chance to finish, for at most `limit` milliseconds, and never fails:
 * signing out must not hang on a slow save or stop because a page's work threw. An unsaved change
 * left behind is still covered by the page's own warning before leaving.
 */
export async function finishBeforeSignOut(
  work: Iterable<BeforeSignOut>,
  limit = SIGN_OUT_WAIT_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeUp = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limit)
  })
  // `.then(task)` also catches work that throws before it returns a promise.
  const finished = Promise.allSettled([...work].map((task) => Promise.resolve().then(task)))
  try {
    await Promise.race([finished, timeUp])
  } finally {
    clearTimeout(timer)
  }
}
