<script setup lang="ts">
// The volunteer directory (#234, plan 08.3), as one page: the groups down the side, and for the
// one picked, who manages it and who is in it, with each person's roles and who they report to.
// Search and a role filter narrow the list; a person opens in a slide-over (the founder's choice
// of design D, 16 December 2026). Community names only, and nothing else about anyone (firm rule
// 3, P3); the server checks `directory.read`. Read in the browser like the other admin data, so
// nothing is cached in the server-rendered page. The group, search, role and view sit in the
// address, so a link opens the same view.
import type { DirectoryPerson } from '~/composables/useDirectory'

definePageMeta({ layout: 'admin' })
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
useHead({ title: () => t('admin.directory.title') })

const {
  data,
  status,
  refresh,
  refusal,
  refusalText,
  roleTitle,
  lines,
  personById,
  groupById,
  groupAndInside,
} = useDirectory()
const people = computed(() => data.value?.people ?? [])
const groups = computed(() => data.value?.groups ?? [])

// The view, kept in the address.
const queryText = (key: string) => (typeof route.query[key] === 'string' ? route.query[key] : '')
function setQuery(changes: Record<string, string>) {
  const query = Object.fromEntries(
    Object.entries({ ...route.query, ...changes }).filter(([, value]) => value !== ''),
  )
  void router.replace({ query })
}
const selected = computed(() => groups.value.find((group) => group.slug === queryText('group')))
// Typed into here and copied to the address, so typing never waits for the router.
const search = ref(queryText('q'))
watch(search, (value) => setQuery({ q: value }))
watch(
  () => queryText('q'),
  (value) => {
    if (value !== search.value) search.value = value
  },
)
const ANY = 'any'
const role = computed({
  get: () => queryText('role') || ANY,
  set: (value: string) => setQuery({ role: value === ANY ? '' : value }),
})
const view = computed(() => (queryText('view') === 'cards' ? 'cards' : 'table'))
const personId = computed({
  get: () => queryText('person') || null,
  set: (value: string | null) => setQuery({ person: value ?? '' }),
})

// The groups down the side: top-level groups first, each with the groups inside it indented.
const nav = computed(() => {
  const rows: { id: string; slug: string; name: string; depth: number; count: number }[] = []
  const seen = new Set<string>()
  const visit = (id: string, depth: number) => {
    const group = groupById.value.get(id)
    if (!group || seen.has(id)) return
    seen.add(id)
    rows.push({ id, slug: group.slug, name: group.name, depth, count: countIn(id) })
    for (const child of group.subgroups) visit(child.id, depth + 1)
  }
  for (const group of groups.value) if (group.parents.length === 0) visit(group.id, 0)
  // A group only inside groups that loop round each other would be missed: list it at the top.
  for (const group of groups.value) visit(group.id, 0)
  return rows
})
const inGroup = (person: DirectoryPerson, ids: Set<string>) =>
  person.groups.some((group) => ids.has(group.id))
function countIn(groupId: string) {
  const ids = groupAndInside(groupId)
  return people.value.filter((person) => inGroup(person, ids)).length
}

const managers = computed(() =>
  selected.value
    ? selected.value.managers
        .map((manager) => personById.value.get(manager.id))
        .filter((found) => found !== undefined)
    : [],
)
const everyoneHere = computed(() => {
  if (!selected.value) return people.value
  const ids = groupAndInside(selected.value.id)
  return people.value.filter((person) => inGroup(person, ids))
})
const matches = (person: DirectoryPerson) => {
  const text = search.value.trim().toLocaleLowerCase('en-GB')
  if (role.value !== ANY && !person.roles.some((held) => held.role === role.value)) return false
  if (!text) return true
  return [visibleText(person.callName), ...person.roles.map(roleTitle)]
    .join(' ')
    .toLocaleLowerCase('en-GB')
    .includes(text)
}
const managersShown = computed(() => managers.value.filter(matches))
const membersShown = computed(() =>
  everyoneHere.value.filter((person) => !managers.value.includes(person) && matches(person)),
)
const filtering = computed(() => search.value.trim() !== '' || role.value !== ANY)
const shownCount = computed(() => managersShown.value.length + membersShown.value.length)

const roleItems = computed(() => {
  const held = new Set(people.value.flatMap((person) => person.roles.map((r) => r.role)))
  return [
    { label: t('admin.directory.any_role'), value: ANY },
    ...[...held]
      .map((key) => ({ label: roleTitle({ role: key, group: null }), value: key }))
      .sort((a, b) => a.label.localeCompare(b.label, 'en-GB')),
  ]
})

function reportsToText(person: DirectoryPerson) {
  const above = (lines.value.reportsTo.get(person.id) ?? [])
    .map((line) => personById.value.get(line.managerId))
    .filter((found) => found !== undefined)
    .map((found) => visibleText(found.callName))
  return above.length > 0 ? above.join(', ') : t('admin.directory.top')
}
/** Who looks after a group nobody manages: the managers of the nearest group above it. */
const fallback = computed(() => {
  if (!selected.value || managers.value.length > 0) return ''
  return lines.value
    .managersAbove(selected.value.id)
    .map((id) => personById.value.get(id))
    .filter((found) => found !== undefined)
    .map((found) => visibleText(found.callName))
    .join(', ')
})
const subtitle = computed(() => {
  const group = selected.value
  if (!group)
    return t('admin.directory.everyone_lead', { count: people.value.length }, people.value.length)
  const parts: string[] = []
  if (group.parents.length > 0)
    parts.push(
      t('admin.directory.sits_inside', {
        groups: group.parents.map((parent) => visibleText(parent.name)).join(', '),
      }),
    )
  parts.push(
    managers.value.length > 0
      ? t('admin.directory.managed_by', {
          people: managers.value.map((m) => visibleText(m.callName)).join(', '),
        })
      : t('admin.directory.nobody_manages'),
  )
  const count = everyoneHere.value.length
  parts.push(
    group.subgroups.length > 0
      ? t('admin.directory.group_count', { count }, count)
      : t('admin.directory.group_count_plain', { count }, count),
  )
  return parts.join(' ')
})
const initial = (name: string) => [...visibleText(name)][0]?.toLocaleUpperCase('en-GB') ?? ''
const isManager = (person: DirectoryPerson) => managers.value.includes(person)
</script>

<template>
  <div class="admin-page admin-page--wide">
    <h1>{{ t('admin.directory.title') }}</h1>
    <p>{{ t('admin.directory.lead') }}</p>

    <div v-if="status === 'pending' && !data" class="directory" role="status">
      <span class="sr-only">{{ t('admin.directory.loading') }}</span>
      <USkeleton class="directory__nav h-80" />
      <div class="directory__main">
        <USkeleton class="h-10 w-48" />
        <USkeleton class="h-12 w-full" />
        <USkeleton class="h-64 w-full" />
      </div>
    </div>
    <UAlert v-else-if="refusal" role="alert" color="error" variant="subtle" :title="refusalText!">
      <template v-if="isSignedOut(refusal)" #description>
        <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
      </template>
      <template v-else-if="refusal !== 'forbidden'" #actions>
        <UButton :label="t('admin.directory.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <UEmpty
      v-else-if="people.length === 0"
      icon="i-lucide-book-user"
      :title="t('admin.directory.none')"
      class="mt-6"
    />
    <div v-else class="directory">
      <nav class="directory__nav" :aria-label="t('admin.directory.groups_label')">
        <ul>
          <li>
            <NuxtLink
              :to="{ query: { view: queryText('view') || undefined } }"
              class="directory__nav-link"
              :aria-current="!selected ? 'page' : undefined"
            >
              <span>{{ t('admin.directory.everyone') }}</span>
              <span class="directory__count" aria-hidden="true">{{ people.length }}</span>
              <span class="sr-only">{{
                t('admin.directory.nav_count', { count: people.length }, people.length)
              }}</span>
            </NuxtLink>
          </li>
          <li v-for="row in nav" :key="row.id">
            <NuxtLink
              :to="{ query: { group: row.slug, view: queryText('view') || undefined } }"
              :class="['directory__nav-link', `directory__nav-link--${Math.min(row.depth, 3)}`]"
              :aria-current="selected?.id === row.id ? 'page' : undefined"
            >
              <span>{{ visibleText(row.name) }}</span>
              <span class="directory__count" aria-hidden="true">{{ row.count }}</span>
              <span class="sr-only">{{
                t('admin.directory.nav_count', { count: row.count }, row.count)
              }}</span>
            </NuxtLink>
          </li>
        </ul>
      </nav>

      <section class="directory__main" aria-labelledby="directory-heading">
        <div class="flex flex-col gap-1">
          <div class="flex flex-wrap items-center gap-3">
            <h2 id="directory-heading" class="m-0">
              {{ selected ? visibleText(selected.name) : t('admin.directory.everyone') }}
            </h2>
            <UBadge
              v-if="selected"
              :label="t(`admin.directory.kinds.${selected.kind}`)"
              color="neutral"
              variant="outline"
            />
          </div>
          <p class="m-0 text-muted">{{ subtitle }}</p>
          <div v-if="selected && selected.subgroups.length > 0" class="directory-chips mt-1">
            <span class="text-muted">{{ t('admin.directory.subgroups') }}</span>
            <NuxtLink
              v-for="child in selected.subgroups"
              :key="child.id"
              :to="{ query: { group: child.slug, view: queryText('view') || undefined } }"
              class="directory-chip directory-chip--link"
            >
              {{ visibleText(child.name) }}
            </NuxtLink>
          </div>
        </div>

        <div class="directory__tools">
          <UFormField
            :label="
              selected
                ? t('admin.directory.search_group', { group: visibleText(selected.name) })
                : t('admin.directory.search_everyone')
            "
            name="q"
            class="directory__search"
          >
            <UInput
              v-model="search"
              type="search"
              icon="i-lucide-search"
              :placeholder="t('admin.directory.search_placeholder')"
              size="lg"
              class="w-full"
            />
          </UFormField>
          <UFormField :label="t('admin.directory.role')" name="role" class="directory__role">
            <USelect v-model="role" :items="roleItems" size="lg" class="w-full" />
          </UFormField>
          <div role="group" :aria-label="t('admin.directory.show_as')" class="directory__view">
            <UButton
              :label="t('admin.directory.table')"
              icon="i-lucide-table-2"
              size="lg"
              :variant="view === 'table' ? 'solid' : 'outline'"
              :aria-pressed="view === 'table'"
              @click="setQuery({ view: '' })"
            />
            <UButton
              :label="t('admin.directory.cards')"
              icon="i-lucide-layout-grid"
              size="lg"
              :variant="view === 'cards' ? 'solid' : 'outline'"
              :aria-pressed="view === 'cards'"
              @click="setQuery({ view: 'cards' })"
            />
          </div>
        </div>
        <p role="status" :class="filtering ? 'm-0 text-sm text-muted' : 'sr-only'">
          <template v-if="filtering">
            {{
              t('admin.directory.showing', {
                shown: shownCount,
                count: everyoneHere.length,
              })
            }}
          </template>
        </p>

        <UEmpty
          v-if="filtering && shownCount === 0"
          icon="i-lucide-search-x"
          :title="t('admin.directory.no_match')"
          :description="
            selected ? t('admin.directory.no_match_group') : t('admin.directory.no_match_everyone')
          "
          :actions="[
            selected
              ? {
                  label: t('admin.directory.search_everyone_instead'),
                  variant: 'outline',
                  onClick: () => setQuery({ group: '' }),
                }
              : {
                  label: t('admin.directory.clear_filters'),
                  variant: 'outline',
                  onClick: () => setQuery({ q: '', role: '' }),
                },
          ]"
        />
        <template v-else>
          <section v-if="selected" class="flex flex-col gap-3" aria-labelledby="managers-heading">
            <h3 id="managers-heading" class="directory__label">
              {{ t('admin.directory.managers_heading') }}
            </h3>
            <p v-if="managers.length === 0" class="directory-note directory-note--empty">
              {{
                fallback
                  ? t('admin.directory.no_manager', {
                      group: visibleText(selected.name),
                      fallback,
                    })
                  : t('admin.directory.no_manager_top', { group: visibleText(selected.name) })
              }}
            </p>
            <p v-else-if="managersShown.length === 0" class="directory-note directory-note--empty">
              {{ t('admin.directory.no_manager_match') }}
            </p>
            <ul v-else class="directory-cards">
              <li v-for="person in managersShown" :key="person.id">
                <button
                  type="button"
                  class="directory-card directory-card--manager"
                  @click="personId = person.id"
                >
                  <span class="directory-mark directory-mark--manager" aria-hidden="true">
                    {{ initial(person.callName) }}
                  </span>
                  <span class="directory-card__text">
                    <strong>{{ visibleText(person.callName) }}</strong>
                    <span class="directory-chips">
                      <span
                        v-for="held in person.roles"
                        :key="`${held.role}:${held.group?.id ?? ''}`"
                        class="directory-chip"
                        >{{ roleTitle(held) }}</span
                      >
                    </span>
                    <span class="text-sm text-muted">
                      {{ t('admin.directory.reports_to_card', { people: reportsToText(person) }) }}
                    </span>
                  </span>
                </button>
              </li>
            </ul>
          </section>

          <section class="flex flex-col gap-3" aria-labelledby="members-heading">
            <h3 id="members-heading" class="directory__label">
              {{
                selected
                  ? t('admin.directory.members_heading')
                  : t('admin.directory.people_heading')
              }}
            </h3>
            <p v-if="membersShown.length === 0" class="directory-note directory-note--empty">
              {{ t('admin.directory.no_members') }}
            </p>
            <div v-else-if="view === 'table'" class="admin-table-scroll">
              <table class="forms-table directory-table" aria-labelledby="members-heading">
                <thead>
                  <tr>
                    <th scope="col">{{ t('admin.directory.name') }}</th>
                    <th scope="col">{{ t('admin.directory.roles') }}</th>
                    <th scope="col">{{ t('admin.directory.reports_to') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="person in membersShown" :key="person.id">
                    <th scope="row">
                      <button type="button" class="directory-name" @click="personId = person.id">
                        <span
                          :class="[
                            'directory-mark',
                            { 'directory-mark--manager': isManager(person) },
                          ]"
                          aria-hidden="true"
                          >{{ initial(person.callName) }}</span
                        >
                        <span class="directory-name__text">{{ visibleText(person.callName) }}</span>
                      </button>
                    </th>
                    <td>
                      <span v-if="person.roles.length > 0" class="directory-chips">
                        <span
                          v-for="held in person.roles"
                          :key="`${held.role}:${held.group?.id ?? ''}`"
                          class="directory-chip"
                          >{{ roleTitle(held) }}</span
                        >
                      </span>
                      <span v-else class="text-muted">{{ t('admin.directory.no_roles') }}</span>
                    </td>
                    <td class="text-muted">{{ reportsToText(person) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <ul v-else class="directory-cards">
              <li v-for="person in membersShown" :key="person.id">
                <button type="button" class="directory-card" @click="personId = person.id">
                  <span class="directory-mark" aria-hidden="true">
                    {{ initial(person.callName) }}
                  </span>
                  <span class="directory-card__text">
                    <strong>{{ visibleText(person.callName) }}</strong>
                    <span v-if="person.roles.length > 0" class="directory-chips">
                      <span
                        v-for="held in person.roles"
                        :key="`${held.role}:${held.group?.id ?? ''}`"
                        class="directory-chip"
                        >{{ roleTitle(held) }}</span
                      >
                    </span>
                    <span class="text-sm text-muted">
                      {{ t('admin.directory.reports_to_card', { people: reportsToText(person) }) }}
                    </span>
                  </span>
                </button>
              </li>
            </ul>
          </section>
        </template>
      </section>
    </div>

    <AdminDirectoryProfile v-model:person-id="personId" />
  </div>
</template>
