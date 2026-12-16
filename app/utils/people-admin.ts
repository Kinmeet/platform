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
