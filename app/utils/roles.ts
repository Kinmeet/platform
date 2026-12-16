import type { ListedRole, OpenRole } from '#shared/volunteer-roles'

/**
 * The listed and open volunteer roles, as cards, in order (ADR-0020). One fetch shared by the
 * home page and the roles list, so the two can't drift. Drafts never reach the browser. `failed`
 * says the list couldn't be read, so a page can say so rather than show an empty list.
 */
export async function useListedRoles() {
  const { data, error } = await useFetch<{ ok: true; roles: ListedRole[] }>('/api/roles', {
    key: 'roles:listed',
  })
  return {
    roles: computed(() => data.value?.roles ?? []),
    failed: computed(() => Boolean(error.value) && !data.value?.ok),
  }
}

/**
 * The open role for a slug from the URL, or a 404 (Q3, #21). A draft or listed role has no page
 * yet, so it is a 404 too.
 */
export async function useOpenRole(slug: unknown): Promise<OpenRole> {
  // Exactly as written: role addresses are lower case, and a mixed-case one is a 404, so the page
  // and its form-page CSP (`ROLE_APPLY_PAGE`) always agree.
  const name = typeof slug === 'string' ? slug : ''
  const { data, error } = await useFetch<{ ok: true; role: OpenRole }>(
    `/api/roles/${encodeURIComponent(name)}`,
    { key: `roles:open:${name}` },
  )
  if (data.value?.ok) return data.value.role
  const status = error.value?.statusCode === 503 ? 503 : 404
  throw createError({
    statusCode: status,
    statusMessage: status === 404 ? 'Not Found' : 'Service Unavailable',
    fatal: true,
  })
}
