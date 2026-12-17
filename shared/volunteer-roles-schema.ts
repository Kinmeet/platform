import { z } from 'zod'
import { ROLE_LIMITS, ROLE_SOURCE_LOCALE, type RoleContent, type RoleText } from './volunteer-roles'

/**
 * The shape of a volunteer role's words, as stored and as an admin sends them (ADR-0020). Server
 * only: see ./volunteer-roles.ts for why the browser never loads these. Whether the words are
 * allowed (the copy checks, and enough for the role's status) is `roleProblems`' job.
 */

// The Workers runtime refuses `eval` and `new Function` anyway; this stops zod trying.
z.config({ jitless: true })

const text = (max: number) => z.string().trim().max(max)
const filled = (max: number) => z.string().trim().min(1).max(max)

export const roleTextSchema = z.strictObject({
  title: filled(ROLE_LIMITS.title),
  summary: text(ROLE_LIMITS.summary),
  tags: z
    .array(z.strictObject({ text: filled(ROLE_LIMITS.tag), paid: z.boolean() }))
    .max(ROLE_LIMITS.tags),
  page: z.strictObject({
    apply: text(ROLE_LIMITS.apply),
    sections: z
      .array(
        z.strictObject({ heading: filled(ROLE_LIMITS.heading), body: filled(ROLE_LIMITS.body) }),
      )
      .max(ROLE_LIMITS.sections),
    glance: z
      .array(z.strictObject({ label: filled(ROLE_LIMITS.label), value: filled(ROLE_LIMITS.value) }))
      .max(ROLE_LIMITS.glance),
    next: z
      .array(
        z.strictObject({
          title: filled(ROLE_LIMITS.stepTitle),
          body: filled(ROLE_LIMITS.stepBody),
        }),
      )
      .max(ROLE_LIMITS.next),
  }),
}) satisfies z.ZodType<RoleText>

export const roleContentSchema = z
  .record(z.enum([ROLE_SOURCE_LOCALE]), roleTextSchema)
  .refine(
    (content) => ROLE_SOURCE_LOCALE in content,
    'source_locale_missing',
  ) satisfies z.ZodType<RoleContent>
