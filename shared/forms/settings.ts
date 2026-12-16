import { z } from 'zod'
import { p4Roles } from '../privacy/roles'
import { LOCALES, SOURCE_LOCALE } from './engine/types'
import { AUDIENCES, type FormSettings } from './policy'

/**
 * The shape of a form's settings as stored and as an admin sends them (ADR-0011). Whether they
 * are allowed is `policyProblems`' job; this only says they are well formed.
 */
export const settingsSchema = z.strictObject({
  purpose: z.string().regex(/^[a-z][a-z_]{0,63}$/),
  readers: z.array(z.enum(p4Roles)).max(p4Roles.length),
  retentionMonths: z.int().min(1).max(120).optional(),
  audience: z.enum(AUDIENCES),
  audienceRoles: z.array(z.enum(p4Roles)).max(p4Roles.length).optional(),
  locales: z
    .array(z.enum(LOCALES))
    .max(LOCALES.length)
    .refine((list) => list.includes(SOURCE_LOCALE), 'source_locale_missing')
    .optional(),
}) satisfies z.ZodType<FormSettings>

/**
 * The slugs a form may not take, because they would clash with a page or read as official. A
 * volunteer role's slug is not listed here: roles live in D1 now (ADR-0020), and a form made with
 * a role's slug is that role's application, at `/roles/<slug>/apply` (Theo, #194). Roles may not
 * take these slugs either.
 */
export const RESERVED_SLUGS: readonly string[] = [
  'admin',
  'api',
  'apply',
  'hello',
  'new',
  'sign-in',
  'test',
]

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/

/** The languages a form is offered in, British English first. */
export function localesOf(settings: Pick<FormSettings, 'locales'>) {
  return settings.locales ?? [SOURCE_LOCALE]
}
