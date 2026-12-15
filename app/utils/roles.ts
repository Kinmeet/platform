import { findRole, type PublishedRole } from '#shared/forms/roles'

/** The published role for a slug from the URL, or a 404 (Q3, #21). */
export function requirePublishedRole(slug: unknown): PublishedRole {
  const role = typeof slug === 'string' ? findRole(slug) : undefined
  if (!role?.published) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  return role
}
