/**
 * The volunteer directory (#234), read once in the browser and shared by the people page and the
 * groups page. The server sends community names, roles and groups only (firm rule 3, P3), and
 * checks `directory.read` on every call.
 */

export interface DirectoryGroupRef {
  id: string
  slug: string
  name: string
  kind: 'local_group' | 'team'
}

export interface DirectoryRole {
  role: string
  group: DirectoryGroupRef | null
}

export interface DirectoryPerson {
  id: string
  callName: string
  roles: DirectoryRole[]
  groups: (DirectoryGroupRef & { member: 'member' | 'manager' })[]
}

export interface DirectoryMember {
  id: string
  callName: string
}

export interface DirectoryGroup extends DirectoryGroupRef {
  roles: DirectoryRole[]
  managers: DirectoryMember[]
  members: DirectoryMember[]
  subgroups: DirectoryGroupRef[]
  parents: DirectoryGroupRef[]
}

const REFUSALS = 'admin.directory.refusals'

export function useDirectory() {
  const { t, te } = useI18n()
  const fetched = useFetch<{ ok: true; people: DirectoryPerson[]; groups: DirectoryGroup[] }>(
    '/api/admin/directory',
    { server: false, key: 'admin:directory' },
  )
  const refusal = computed(() =>
    fetched.error.value ? (refusalOf(fetched.error.value) ?? 'failed') : null,
  )
  const refusalText = computed(() =>
    refusal.value ? refusalMessage(refusal.value, { t, te }, [REFUSALS, BUILDER_REFUSALS]) : null,
  )

  /** A role's title, with its local group when it is limited to one: "Organiser for Sample Group". */
  function roleTitle(held: DirectoryRole): string {
    const key = `forms.builder.roles.${held.role}`
    const role = te(key) ? t(key) : held.role
    return held.group
      ? t('admin.directory.scoped_role', { role, group: visibleText(held.group.name) })
      : role
  }

  return { ...fetched, refusal, refusalText, roleTitle }
}
