/**
 * What the people and groups admin pages share (#230 part 2): their refusal words, the way to
 * confirm with a passkey and come back, role names, and dates in UK format.
 */
import type { RefusalI18n } from './refusal'

/** The words for a refusal code from the people or groups routes. */
export function peopleRefusal(code: string | null | undefined, i18n: RefusalI18n): string {
  if (code && i18n.te(`admin.people.refusals.${code}`)) {
    return i18n.t(`admin.people.refusals.${code}`)
  }
  return i18n.t('admin.people.refusals.failed')
}

/** The passkey re-check, coming back to `next` (a path on this site). */
export function passkeyConfirmLink(next: string): string {
  return `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(next)}`
}

/** A role's name, or its id when there are no words for it yet (a role added since). */
export function roleName(role: string, i18n: RefusalI18n): string {
  const key = `admin.people.role_names.${role}`
  return i18n.te(key) ? i18n.t(key) : role
}

const whenFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/London',
})

/** Unix seconds as "25 October 2026 at 14:30". */
export function adminWhen(seconds: number): string {
  return whenFormat.format(new Date(seconds * 1000))
}

const dayFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeZone: 'Europe/London',
})

/** Unix seconds as "25 Oct 2026", for a table column. */
export function adminDay(seconds: number): string {
  return dayFormat.format(new Date(seconds * 1000))
}

const longDayFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeZone: 'Europe/London',
})

/** Unix seconds as "25 October 2026", for a date in a sentence, where months are in full. */
export function adminLongDay(seconds: number): string {
  return longDayFormat.format(new Date(seconds * 1000))
}

/**
 * A Kinmeet mailbox suggested from a community name (E3): lower-case, accents taken off, words
 * joined by dots, and only letters, numbers, dots and dashes, never two dots together or one at
 * either end, so it fits the server's mailbox rule. "Test Zoë Örn" becomes "test.zoe.orn". A
 * name with nothing usable gives "", and the admin types one. The server still checks it, and
 * refuses a reserved name such as "admin".
 */
export function mailboxFrom(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9.-]/g, '')
    .replace(/[.-]*\.[.-]*/g, '.')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64)
    .replace(/[.-]+$/, '')
}

/** The statuses the people list can show on its own, in the order its filters list them. */
export const peopleStatuses = ['active', 'invited', 'suspended', 'closed'] as const
export type PeopleStatus = (typeof peopleStatuses)[number]

/** Not `warning`: its subtle badge text fails the contrast check (WCAG 1.4.3). */
export const peopleStatusColour = {
  invited: 'info',
  active: 'success',
  suspended: 'error',
  closed: 'neutral',
} as const
