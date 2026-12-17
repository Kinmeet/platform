import { copyProblems, normaliseForChecks } from './forms/copy'

/**
 * Volunteer roles: the roles we're recruiting for, as the public site lists them (#19, ADR-0020).
 *
 * Admins write and order them in the admin, and they're kept in D1 (`volunteer_roles`), so a new
 * role or a change of wording needs no release. They are not the P4 roles that decide what a
 * signed-in person may do: those stay reviewed code in `shared/privacy/roles.ts`.
 *
 * A role's words are stored admin text (ADR-0011, .claude/rules/terminology-and-copy.md): kept
 * per locale with an en-GB fallback, checked like `check:copy` before they're saved, and always
 * shown as text, never as HTML or Markdown. A role's application form is the stored form with the
 * role's slug, built in the forms builder; this module never holds questions.
 *
 * No zod here on purpose: the admin pages and the public pages import this, and zod's check for
 * whether it may compile code runs `Function`, which our content security policy refuses. The
 * schemas are in ./volunteer-roles-schema.ts, which only the server imports.
 */

/**
 * Where a role shows:
 * - `draft`: in the admin only;
 * - `listed`: a card on the home page and the roles list, with no page yet;
 * - `open`: a card, its own page and its application form.
 */
export const ROLE_STATUSES = ['draft', 'listed', 'open'] as const
export type RoleStatus = (typeof ROLE_STATUSES)[number]

/** The locale every role is written in first, and falls back to. */
export const ROLE_SOURCE_LOCALE = 'en-GB'

/** Most of each part a role may have, and the longest text in each place. */
export const ROLE_LIMITS = {
  title: 80,
  summary: 400,
  tags: 6,
  tag: 60,
  apply: 60,
  sections: 10,
  heading: 100,
  body: 3000,
  glance: 10,
  label: 60,
  value: 300,
  next: 8,
  stepTitle: 100,
  stepBody: 600,
} as const

/** Kebab-case, 2 to 32 characters, as form slugs, because the role's form takes the same slug. */
export const ROLE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])$/

/** A role's words in one locale. `roleTextSchema` in ./volunteer-roles-schema.ts checks them. */
export interface RoleText {
  title: string
  summary: string
  tags: { text: string; paid: boolean }[]
  page: {
    apply: string
    sections: { heading: string; body: string }[]
    glance: { label: string; value: string }[]
    next: { title: string; body: string }[]
  }
}

/** A role's words in each locale it is written in; en-GB is always there. */
export type RoleContent = { [ROLE_SOURCE_LOCALE]: RoleText }

/** A role as the admin sees it. */
export interface VolunteerRole {
  id: string
  slug: string
  status: RoleStatus
  /** 1 is listed first. */
  position: number
  /** Bumped on every save, so two people editing at once never overwrite each other. */
  revision: number
  content: RoleContent
}

/** A role as a card on the home page and the roles list. */
export interface ListedRole {
  slug: string
  status: Exclude<RoleStatus, 'draft'>
  title: string
  summary: string
  tags: RoleText['tags']
}

/** An open role as its page and application draw it. */
export interface OpenRole extends ListedRole {
  status: 'open'
  page: RoleText['page']
  /** The P3 purpose its application form collects for, which sets what the form says it keeps. */
  purpose?: string | null
}

/** A blank role, as a new one starts. */
export function blankRoleText(title: string): RoleText {
  return { title, summary: '', tags: [], page: { apply: '', sections: [], glance: [], next: [] } }
}

/** The words to show: the locale asked for if the role is written in it, otherwise en-GB. */
export function roleTextFor(content: RoleContent, locale: string = ROLE_SOURCE_LOCALE): RoleText {
  return (content as Record<string, RoleText>)[locale] ?? content[ROLE_SOURCE_LOCALE]!
}

/** Every piece of text in a role, with where it is, for the copy checks. */
function textsOf(role: RoleText): { where: string; value: string }[] {
  return [
    { where: 'title', value: role.title },
    { where: 'summary', value: role.summary },
    ...role.tags.map((tag, index) => ({ where: `tags.${index}`, value: tag.text })),
    { where: 'page.apply', value: role.page.apply },
    ...role.page.sections.flatMap((section, index) => [
      { where: `page.sections.${index}.heading`, value: section.heading },
      { where: `page.sections.${index}.body`, value: section.body },
    ]),
    ...role.page.glance.flatMap((row, index) => [
      { where: `page.glance.${index}.label`, value: row.label },
      { where: `page.glance.${index}.value`, value: row.value },
    ]),
    ...role.page.next.flatMap((step, index) => [
      { where: `page.next.${index}.title`, value: step.title },
      { where: `page.next.${index}.body`, value: step.body },
    ]),
  ]
}

/** One thing wrong with a role: where it is and what, as codes the admin page words. */
export interface RoleProblem {
  locale: string
  /** A path such as `summary` or `page.sections.2.body`; empty for the role as a whole. */
  where: string
  code: string
}

/**
 * The one phrase the credentials check lets through in a role's words (Ezra, #383): "bank
 * account", but only when no word that asks for its details follows, so "bank account number" or
 * "bank account details" is still refused. The text is normalised first, as the checks read it,
 * so hidden or full-width characters can't hide the word that follows.
 */
const ROLE_WORDS_ALLOWED =
  /\bbank accounts?\b(?![\s'’:(\-–—]*s?[\s'’:(\-–—]*(?:numbers?|nos?\b|details?|info(?:rmation)?|log[- ]?ins?|sign[- ]?ins?|passwords?|pins?|usernames?))/giu

/**
 * What stops a role being saved as it is, or shown at this status. Copy problems (banned terms and
 * US spellings) stop any save, even a draft's, so nothing that fails them is ever stored. So does
 * the check for text that asks for passwords, codes or bank details, with one phrase let through:
 * describing a role may need "bank account" (a trustee co-signs for it). A listed role needs a
 * summary; an open one needs its whole page too. Whether its application form is ready is the
 * server's check, because only the server can see the form.
 */
export function roleProblems(content: RoleContent, status: RoleStatus): RoleProblem[] {
  const problems: RoleProblem[] = []
  for (const [locale, role] of Object.entries(content) as [string, RoleText][]) {
    for (const { where, value } of textsOf(role))
      for (const code of copyProblems(normaliseForChecks(value).replace(ROLE_WORDS_ALLOWED, '')))
        problems.push({ locale, where, code })
    // A paid tag is shown in green, so its words must say so too: colour alone isn't enough
    // (WCAG 1.4.1).
    role.tags.forEach((tag, index) => {
      if (tag.paid && !/\bpaid\b/i.test(tag.text))
        problems.push({ locale, where: `tags.${index}`, code: 'paid_unsaid' })
    })
    if (status === 'draft') continue
    if (role.summary === '') problems.push({ locale, where: 'summary', code: 'required' })
    if (status !== 'open') continue
    if (role.page.apply === '') problems.push({ locale, where: 'page.apply', code: 'required' })
    for (const part of ['sections', 'glance', 'next'] as const)
      if (role.page[part].length === 0)
        problems.push({ locale, where: `page.${part}`, code: 'required' })
  }
  return problems
}

/** The card for a role. */
export function listedRoleOf(
  role: Pick<VolunteerRole, 'slug' | 'status' | 'content'>,
  locale?: string,
): ListedRole {
  const words = roleTextFor(role.content, locale)
  return {
    slug: role.slug,
    status: role.status === 'open' ? 'open' : 'listed',
    title: words.title,
    summary: words.summary,
    tags: words.tags,
  }
}

/** The page for an open role. */
export function openRoleOf(
  role: Pick<VolunteerRole, 'slug' | 'content'>,
  locale?: string,
): OpenRole {
  const words = roleTextFor(role.content, locale)
  return { ...listedRoleOf({ ...role, status: 'open' }, locale), status: 'open', page: words.page }
}
