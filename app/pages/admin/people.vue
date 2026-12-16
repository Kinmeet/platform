<script setup lang="ts">
// Everyone with an account (#230 part 2, ADR-0016): community name, how they sign in, status,
// roles, groups and when they last signed in. Never a legal name, and never an own-email address.
// The server checks `people.read` and records the opening in the audit log.
//
// The list stays on screen while a person, or adding a person, opens over it in a slide-over
// (the founder's rule for the whole dashboard): those are the child pages `people/[id].vue` and
// `people/new.vue`, so each still has its own address. The search and the filter live in the
// address too, so going back to the list finds it as it was left.
import type { LocationQueryRaw } from 'vue-router'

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
  status: PeopleStatus
  lastSignInAt: number | null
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
const route = useRoute()
const router = useRouter()
useHead({ title: () => t('admin.people.title') })

const { data, status, error, refresh } = useFetch<{ ok: true; people: Person[]; groups: Group[] }>(
  '/api/admin/people',
  { server: false, key: 'admin:people' },
)
const { data: me } = useFetch<{ permissions: string[]; address?: string }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})
const canInvite = computed(() => me.value?.permissions.includes('people.invite') ?? false)
const domain = computed(() => me.value?.address?.split('@')[1] ?? 'kinmeet.org.uk')
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const groupName = computed(
  () => new Map((data.value?.groups ?? []).map((group) => [group.id, group.name])),
)

function roleText(held: RoleHeld) {
  const role = roleName(held.role, { t, te })
  const group = held.groupId ? groupName.value.get(held.groupId) : undefined
  return group ? t('admin.people.role_in_group', { role, group }) : role
}

// The search and the filter, kept in the address.
type Filter = 'all' | PeopleStatus
const filter = computed<Filter>(() => {
  const value = route.query.status
  return typeof value === 'string' && (peopleStatuses as readonly string[]).includes(value)
    ? (value as PeopleStatus)
    : 'all'
})
const search = computed(() => (typeof route.query.q === 'string' ? route.query.q : ''))
// The route's query only changes once its navigation finishes, so a change made straight after
// another (a filter, then typing) builds on the one still on its way, not on the old query.
let comingQuery: LocationQueryRaw | null = null
function setQuery(change: Record<string, string | undefined>) {
  const merged: LocationQueryRaw = { ...(comingQuery ?? route.query), ...change }
  const query = Object.fromEntries(Object.entries(merged).filter(([, value]) => Boolean(value)))
  comingQuery = query
  router.replace({ query }).finally(() => {
    if (comingQuery === query) comingQuery = null
  })
}
function onSearch(value: string | number) {
  setQuery({ q: String(value).trim() ? String(value) : undefined })
}

function matches(person: Person, words: string) {
  if (!words) return true
  const haystack = [
    person.callName,
    person.mailbox ? `${person.mailbox}@${domain.value}` : '',
    ...person.roles.map(roleText),
    ...person.groups.map((membership) => groupName.value.get(membership.groupId) ?? ''),
  ]
    .join(' ')
    .toLocaleLowerCase('en-GB')
  return haystack.includes(words)
}
const searched = computed(() => {
  const words = search.value.trim().toLocaleLowerCase('en-GB')
  return (data.value?.people ?? []).filter((person) => matches(person, words))
})
// "Everyone" leaves closed accounts out: they are on their way to being deleted.
const inFilter = (person: Person, which: Filter) =>
  which === 'all' ? person.status !== 'closed' : person.status === which
const shown = computed(() => searched.value.filter((person) => inFilter(person, filter.value)))
const filters = computed(() =>
  (['all', ...peopleStatuses] as Filter[]).map((which) => ({
    which,
    label: t(`admin.people.filters.${which}`),
    count: searched.value.filter((person) => inFilter(person, which)).length,
  })),
)

const opened = computed(() => (typeof route.params.id === 'string' ? route.params.id : null))
// Closing a person's slide-over puts focus back on their row, where the person was. If an action
// took them out of the list shown (closed under Everyone, suspended under Active), focus goes to
// the page's heading instead of being lost (Robin and Theo, #401).
const heading = ref<HTMLElement | null>(null)
watch(opened, async (now, before) => {
  if (now || !before) return
  await nextTick()
  const row = document.querySelector<HTMLElement>(`[data-person="${CSS.escape(before)}"]`)
  ;(row ?? heading.value)?.focus()
})
const personLink = (id: string) => ({ path: `/admin/people/${id}`, query: route.query })
const addLink = computed(() => ({ path: '/admin/people/new', query: route.query }))
</script>

<template>
  <div class="admin-page">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0 max-w-3xl">
        <h1 ref="heading" tabindex="-1">{{ t('admin.people.title') }}</h1>
        <p class="mt-2 text-muted">{{ t('admin.people.lead') }}</p>
      </div>
      <UButton
        v-if="canInvite"
        class="shrink-0"
        :to="addLink"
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
    <template v-else>
      <div class="people-filters" role="group" :aria-label="t('admin.people.filter_label')">
        <button
          v-for="item in filters"
          :key="item.which"
          type="button"
          class="people-filter"
          :aria-pressed="filter === item.which"
          @click="setQuery({ status: item.which === 'all' ? undefined : item.which })"
        >
          <span class="people-filter__count">{{ item.count }}</span>
          <span>{{ item.label }}</span>
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-3">
        <UInput
          :model-value="search"
          type="search"
          icon="i-lucide-search"
          class="w-full max-w-md"
          :aria-label="t('admin.people.search_label')"
          :placeholder="t('admin.people.search_placeholder')"
          autocomplete="off"
          @update:model-value="onSearch"
        />
        <p class="text-muted" role="status">
          {{ t('admin.people.showing', { count: shown.length }, shown.length) }}
        </p>
      </div>

      <div v-if="shown.length > 0" class="admin-table-scroll">
        <table class="forms-table people-table" role="table">
          <caption class="sr-only">
            {{
              t('admin.people.caption')
            }}
          </caption>
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">{{ t('admin.people.name') }}</th>
              <th scope="col" role="columnheader">{{ t('admin.people.status_heading') }}</th>
              <th scope="col" role="columnheader">{{ t('admin.people.roles_heading') }}</th>
              <th scope="col" role="columnheader">{{ t('admin.people.groups_heading') }}</th>
              <th scope="col" role="columnheader" class="admin-number">
                {{ t('admin.people.last_sign_in') }}
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            <tr
              v-for="person in shown"
              :key="person.id"
              role="row"
              :class="{ 'people-table__open': opened === person.id }"
            >
              <th scope="row" role="rowheader">
                <NuxtLink
                  :to="personLink(person.id)"
                  :data-person="person.id"
                  :aria-current="opened === person.id ? 'true' : undefined"
                  >{{ visibleText(person.callName) }}</NuxtLink
                >
                <span class="people-table__how">
                  <UIcon
                    :name="person.mailbox ? 'i-lucide-key-round' : 'i-lucide-mail'"
                    class="size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <template v-if="person.mailbox">{{ `${person.mailbox}@${domain}` }}</template>
                  <template v-else>{{ t('admin.people.kinds.own_email') }}</template>
                </span>
              </th>
              <td role="cell" :data-label="t('admin.people.status_heading')">
                <UBadge
                  variant="subtle"
                  :color="peopleStatusColour[person.status]"
                  :label="t(`admin.people.statuses.${person.status}`)"
                />
              </td>
              <td role="cell" :data-label="t('admin.people.roles_heading')">
                <span v-if="person.roles.length === 0" class="text-muted">{{
                  t('admin.people.no_roles')
                }}</span>
                <ul v-else class="people-chips">
                  <li v-for="held in person.roles" :key="held.id">{{ roleText(held) }}</li>
                </ul>
              </td>
              <td role="cell" :data-label="t('admin.people.groups_heading')">
                <span v-if="person.groups.length === 0" class="text-muted">{{
                  t('admin.people.no_groups')
                }}</span>
                <ul v-else>
                  <li v-for="membership in person.groups" :key="membership.groupId">
                    {{ groupName.get(membership.groupId) ?? membership.groupId }}
                    <template v-if="membership.role === 'manager'">
                      ({{ t('admin.people.manager') }})
                    </template>
                  </li>
                </ul>
              </td>
              <td role="cell" class="admin-number" :data-label="t('admin.people.last_sign_in')">
                <span v-if="person.lastSignInAt">{{ adminDay(person.lastSignInAt) }}</span>
                <span v-else class="text-muted">{{ t('admin.people.person.never') }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="people-none">
        <h2>{{ t('admin.people.none_match') }}</h2>
        <p class="text-muted">{{ t('admin.people.none_match_lead') }}</p>
        <UButton
          variant="outline"
          :label="t('admin.people.show_everyone')"
          @click="setQuery({ q: undefined, status: undefined })"
        />
      </div>
    </template>

    <!-- A person, or adding a person, opens over the list. -->
    <NuxtPage />
  </div>
</template>
