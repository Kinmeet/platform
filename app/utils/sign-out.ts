import type { InjectionKey } from 'vue'

/** Work a page must finish before its person signs out, such as sending an unsaved change. */
export type BeforeSignOut = () => Promise<void>

/**
 * Provided by the admin layout (#208): a page registers what it must finish before signing out,
 * and gets back a function that removes it again. Pages outside the admin layout get nothing.
 */
export const BEFORE_SIGN_OUT: InjectionKey<(work: BeforeSignOut) => () => void> =
  Symbol('admin.before-sign-out')
