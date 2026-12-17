/**
 * What the email sign-in link's page, its email and its server share (#232,
 * ADR-0016 "Signing in"), so the copy says what the server does.
 */

/** How long a link works, in minutes (ADR-0016). */
export const EMAIL_LINK_MINUTES = 15

/** How long a link works, in seconds. */
export const EMAIL_LINK_SECONDS = EMAIL_LINK_MINUTES * 60

/**
 * Whether `value` has the shape of an email address: one `@`, with something
 * on both sides and no spaces, once spaces around it are taken off (the
 * server normalises the address as it looks it up). A format check only, so
 * it says nothing about whether an address has an account.
 */
export function looksLikeEmailAddress(value: string): boolean {
  return /^[^@\s]+@[^@\s]+$/.test(value.trim())
}
