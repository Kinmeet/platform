import { findPurpose, purposes, type PurposeId } from '../privacy/purposes'

/**
 * Where a stored form lives in the admin (#321). The forms engine is shared, but an admin reaches
 * each form through the area its purpose belongs to: say hello messages in one place, applications
 * for roles in another. This is the one map from purpose to area; the purposes themselves stay in
 * `shared/privacy/purposes.ts`, which needs the Privacy and Safeguarding Reviewer to change.
 */
export const formAreas = ['hello', 'applications'] as const
export type FormArea = (typeof formAreas)[number]

/** Each area's admin page. */
export const areaPaths: Readonly<Record<FormArea, string>> = {
  hello: '/admin/hello',
  applications: '/admin/applications',
}

/**
 * The area a purpose belongs to: `say_hello` is the say hello messages, and every purpose whose
 * reviewed entry declares `kind: 'application'` is an application. A purpose that isn't in the
 * reviewed list, or fits neither, has no area, so its forms are only reachable by their own address.
 */
export function areaOf(purpose: string | null | undefined): FormArea | null {
  const found = typeof purpose === 'string' ? findPurpose(purpose) : undefined
  if (!found) return null
  if (purpose === 'say_hello') return 'hello'
  if (found.kind === 'application') return 'applications'
  return null
}

/** The purposes a new application form may start under, in the order the purposes list them. */
export const applicationPurposes: readonly PurposeId[] = (
  Object.keys(purposes) as PurposeId[]
).filter((id) => areaOf(id) === 'applications')

/** A form as the editor and the responses screen load it: the purpose is in its versions. */
interface Versions {
  live?: { settings: { purpose: string } } | null
  working?: { settings: { purpose: string } } | null
}

/**
 * The area a loaded form belongs to: its live version's purpose first, as its responses were
 * collected under it, then its working version's. Until the form has loaded, none.
 */
export function formAreaOf(form: Versions | null | undefined): FormArea | null {
  return areaOf(form?.live?.settings.purpose ?? form?.working?.settings.purpose)
}

/**
 * The way back from a form's editor or responses to its area, and the i18n key of the link's
 * words. The live version's purpose comes first, as its responses were collected under it. Until
 * the form has loaded, or if it has no area, the way back is the admin home.
 */
export function backToArea(form: Versions | null | undefined): { to: string; label: string } {
  const area = formAreaOf(form)
  return area
    ? { to: areaPaths[area], label: `admin.areas.back.${area}` }
    : { to: '/admin', label: 'admin.areas.back.home' }
}
