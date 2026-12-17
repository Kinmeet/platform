/**
 * Turning a refusal code from an admin route into words (APP-03, #207). The server sends a short
 * code in the body of a failed request (`{ ok: false, error: 'signed_out' }`); `refusalOf` in
 * `useFormDraft.ts` reads it. Every admin screen looks the code up here, so a code no screen has
 * words for says the generic failure, never the raw key.
 */

/** The parts of the i18n composer the lookup needs, so it can be tested without Nuxt. */
export interface RefusalI18n {
  t: (key: string) => string
  te: (key: string) => boolean
}

/** Where the builder and the admin screens keep their refusal words, in the order looked at. */
export const BUILDER_REFUSALS = 'forms.builder.refusals'
const FALLBACK = `${BUILDER_REFUSALS}.failed`

/**
 * The words for a refusal code: the first of `scopes` that has the code, or the generic failure
 * ("That didn't work…") when none does or there is no code.
 */
export function refusalMessage(
  code: string | null | undefined,
  { t, te }: RefusalI18n,
  scopes: readonly string[] = [BUILDER_REFUSALS],
): string {
  if (code) {
    for (const scope of scopes) {
      const key = `${scope}.${code}`
      if (te(key)) return t(key)
    }
  }
  return t(FALLBACK)
}

/** True when the refusal means the person's sign-in has ended, so trying again can't help. */
export function isSignedOut(code: string | null | undefined): boolean {
  return code === 'signed_out'
}

/**
 * Whether trying the same request again could help. Not when the sign-in has ended (sign in
 * again), the person may not (asking again changes nothing), it is gone, or it needs a passkey
 * check first: each of those has its own way on.
 */
export function canTryAgain(code: string | null | undefined): boolean {
  return !['signed_out', 'forbidden', 'not_found', 'step_up_required'].includes(code ?? '')
}

/** The way to sign in again and come back to `next` (a path on this site, such as the page's). */
export function signInAgainLink(next: string): string {
  return `/api/auth/sign-in?next=${encodeURIComponent(next)}`
}
