/**
 * The volunteer directory (#234), read once in the browser and shared by the directory page and
 * the org chart. The server sends community names, roles and groups only (firm rule 3, P3), and
 * checks `directory.read` on every call.
 */
import { reportingLines } from '#shared/directory/reporting'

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
    // The page and its slide-over both call this: `defer` makes the second call wait for the
    // first request instead of cancelling it, so one visit is one read and one audit entry.
    { server: false, key: 'admin:directory', dedupe: 'defer' },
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

  /** Who reports to whom, worked out from group managers and nesting (shared/directory). */
  const lines = computed(() =>
    fetched.data.value
      ? reportingLines(fetched.data.value.people, fetched.data.value.groups)
      : reportingLines([], []),
  )
  const personById = computed(
    () => new Map((fetched.data.value?.people ?? []).map((person) => [person.id, person])),
  )
  const groupById = computed(
    () => new Map((fetched.data.value?.groups ?? []).map((group) => [group.id, group])),
  )
  /** A group and every group inside it, at any depth. */
  function groupAndInside(groupId: string): Set<string> {
    const found = new Set<string>([groupId])
    const queue = [groupId]
    while (queue.length > 0) {
      for (const child of groupById.value.get(queue.shift()!)?.subgroups ?? []) {
        if (found.has(child.id)) continue
        found.add(child.id)
        queue.push(child.id)
      }
    }
    return found
  }

  return {
    ...fetched,
    refusal,
    refusalText,
    roleTitle,
    lines,
    personById,
    groupById,
    groupAndInside,
  }
}
