<script setup lang="ts">
// Everyone with an account (#230 part 2, ADR-0016): community name, kind of account, status,
// roles and groups. Never a legal name, and never an own-email address. The server checks
// `people.read` and records the opening in the audit log.
interface RoleHeld {
  id: string
  role: string
  groupId: string | null
}
interface Person {
  id: string
  kind: 'managed' | 'own_email'
  callName: string
  mailbox: string | null
  status: 'invited' | 'active' | 'suspended' | 'closed'
  roles: RoleHeld[]
  groups: { groupId: string; role: 'member' | 'manager' }[]
}
interface Group {
  id: string
  kind: 'local_group' | 'team'
  name: string
}

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
useHead({ title: () => t('admin.people.title') })

const { data, status, error, refresh } = useFetch<{ ok: true; people: Person[]; groups: Group[] }>(
  '/api/admin/people',
  { server: false, key: 'admin:people' },
)
const { data: me } = useFetch<{ permissions: string[] }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})
const canInvite = computed(() => me.value?.permissions.includes('people.invite') ?? false)
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const groupName = computed(
  () => new Map((data.value?.groups ?? []).map((group) => [group.id, group.name])),
)

function roleText(held: RoleHeld) {
  const role = roleName(held.role, { t, te })
  const group = held.groupId ? groupName.value.get(held.groupId) : undefined
  return group ? t('admin.people.role_in_group', { role, group }) : role
}

// Not `warning`: its subtle badge text fails the contrast check (WCAG 1.4.3).
const statusColour = {
  invited: 'info',
  active: 'success',
  suspended: 'error',
  closed: 'neutral',
} as const
</script>

<template>
  <div class="admin-page">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0 max-w-3xl">
        <h1>{{ t('admin.people.title') }}</h1>
        <p class="mt-2 text-muted">{{ t('admin.people.lead') }}</p>
      </div>
      <UButton
        v-if="canInvite"
        class="shrink-0"
        to="/admin/people/new"
        :label="t('admin.people.add')"
        icon="i-lucide-user-plus"
      />
    </div>

    <p v-if="status === 'pending' && !data" role="status">{{ t('admin.people.loading') }}</p>
    <div v-else-if="refusal" role="alert">
      <AdminPeopleRefusal :code="refusal" />
      <UButton
        v-if="refusal !== 'forbidden' && !isSignedOut(refusal)"
        class="mt-2"
        :label="t('admin.people.try_again')"
        variant="outline"
        @click="refresh()"
      />
    </div>
    <p v-else-if="(data?.people.length ?? 0) === 0">{{ t('admin.people.none') }}</p>
    <div v-else class="admin-table-scroll">
      <table class="forms-table">
        <caption class="sr-only">
          {{
            t('admin.people.caption')
          }}
        </caption>
        <thead>
          <tr>
            <th scope="col">{{ t('admin.people.name') }}</th>
            <th scope="col">{{ t('admin.people.account') }}</th>
            <th scope="col">{{ t('admin.people.status_heading') }}</th>
            <th scope="col">{{ t('admin.people.roles_heading') }}</th>
            <th scope="col">{{ t('admin.people.groups_heading') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="person in data?.people ?? []" :key="person.id">
            <td>
              <NuxtLink :to="`/admin/people/${person.id}`">{{
                visibleText(person.callName)
              }}</NuxtLink>
            </td>
            <td>
              {{ t(`admin.people.kinds.${person.kind}`) }}
              <template v-if="person.mailbox">
                <br />
                <span class="text-sm">{{
                  t('admin.people.managed_address', { mailbox: person.mailbox })
                }}</span>
              </template>
            </td>
            <td>
              <UBadge
                variant="subtle"
                :color="statusColour[person.status]"
                :label="t(`admin.people.statuses.${person.status}`)"
              />
            </td>
            <td>
              <span v-if="person.roles.length === 0">{{ t('admin.people.no_roles') }}</span>
              <ul v-else>
                <li v-for="held in person.roles" :key="held.id">{{ roleText(held) }}</li>
              </ul>
            </td>
            <td>
              <span v-if="person.groups.length === 0">{{ t('admin.people.no_groups') }}</span>
              <ul v-else>
                <li v-for="membership in person.groups" :key="membership.groupId">
                  {{ groupName.get(membership.groupId) ?? membership.groupId }}
                  <template v-if="membership.role === 'manager'">
                    ({{ t('admin.people.manager') }})
                  </template>
                </li>
              </ul>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
