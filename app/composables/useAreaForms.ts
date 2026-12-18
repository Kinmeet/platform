import { areaOf, type FormArea } from '#shared/forms/areas'

/** A form as the admin list gives it: names, states, purpose and counts, never an answer. */
export interface AreaForm {
  id: string
  slug: string
  status: 'draft' | 'open' | 'closed'
  liveVersion: number | null
  purpose: string | null
  /** Responses stored and not yet past their deletion date. */
  kept: number
  /** Of those, the ones with no decision yet. */
  waiting: number
  /** When the oldest waiting one arrived (Unix seconds), or `null` when none waits. */
  oldestWaitingAt: number | null
  /** Of those kept, the ones nobody has replied to yet (D31). */
  unreplied: number
  /** When the oldest unreplied one arrived (Unix seconds, a day only), or `null` when none. */
  oldestUnrepliedAt: number | null
}

/**
 * The forms in one admin area (#321), from the same list the forms page reads. Read in the
 * browser, like the rest of the admin data; the server checks the permission again. The admin
 * overview passes `immediate: false` and reads the list only once it knows the person may.
 */
export function useAreaForms(area: FormArea, { immediate = true }: { immediate?: boolean } = {}) {
  const { data, status, error, refresh } = useFetch<{ ok: true; forms: AreaForm[] }>(
    '/api/admin/f',
    { server: false, key: 'admin:forms', immediate },
  )
  const forms = computed(() =>
    (data.value?.forms ?? []).filter((form) => areaOf(form.purpose) === area),
  )
  const refusal = computed(() => (error.value ? refusalOf(error.value) : null))
  const loading = computed(() => isLoading(status.value, data.value))
  return { forms, error, refusal, loading, status, refresh }
}
