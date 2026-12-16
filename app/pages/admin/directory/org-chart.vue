<script setup lang="ts">
// The org chart (#234; design E, chosen by the founder on 16 December 2026): the board, then who
// reports to whom, worked out from who manages each group (shared/directory). The same data and
// permission as the directory, so nothing new is read, sent or stored: community names and roles
// only (firm rule 3, P3). A person opens in the directory's slide-over.
import { orgChart } from '#shared/directory/org-chart'
import { ORG_CHART } from '~/composables/useOrgChart'

definePageMeta({ layout: 'admin' })
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
useHead({ title: () => t('admin.org_chart.title') })

const { data, status, refresh, refusal, refusalText, roleTitle, lines, personById, groupById } =
  useDirectory()
const people = computed(() => data.value?.people ?? [])

const queryText = (key: string) => (typeof route.query[key] === 'string' ? route.query[key] : '')
function setQuery(changes: Record<string, string>) {
  const query = Object.fromEntries(
    Object.entries({ ...route.query, ...changes }).filter(([, value]) => value !== ''),
  )
  void router.replace({ query })
}
const personId = computed({
  get: () => queryText('person') || null,
  set: (value: string | null) => setQuery({ person: value ?? '' }),
})
const search = ref(queryText('q'))
watch(search, (value) => setQuery({ q: value }))
const showSafeguarding = computed({
  get: () => queryText('safeguarding') === 'shown',
  set: (value: boolean) => setQuery({ safeguarding: value ? 'shown' : '' }),
})

const SAFEGUARDING_ROLES = ['safeguarding_lead', 'group_safeguarding_contact']
const board = computed(() =>
  people.value.filter((person) => person.roles.some((held) => held.role === 'trustee')),
)
const chart = computed(() =>
  orgChart(
    people.value.map((person) => person.id),
    lines.value,
    new Set(board.value.map((person) => person.id)),
  ),
)

const name = (id: string) => {
  const person = personById.value.get(id)
  return person ? visibleText(person.callName) : ''
}
const role = (id: string) => {
  const held = personById.value.get(id)?.roles[0]
  return held ? roleTitle(held) : ''
}
const searching = computed(() => search.value.trim() !== '')
const matched = computed<ReadonlySet<string>>(() => {
  const text = search.value.trim().toLocaleLowerCase('en-GB')
  if (!text) return new Set()
  return new Set(
    people.value
      .filter((person) =>
        [visibleText(person.callName), ...person.roles.map(roleTitle)]
          .join(' ')
          .toLocaleLowerCase('en-GB')
          .includes(text),
      )
      .map((person) => person.id),
  )
})
const onLine = computed<ReadonlySet<string>>(
  () => new Set([...matched.value].flatMap((id) => lines.value.lineUp(id))),
)
const safeguarding = computed<ReadonlySet<string>>(() =>
  showSafeguarding.value
    ? new Set(
        people.value
          .filter((person) => person.roles.some((held) => SAFEGUARDING_ROLES.includes(held.role)))
          .map((person) => person.id),
      )
    : new Set(),
)

provide(ORG_CHART, {
  name,
  role,
  groupName: (id) => {
    const group = groupById.value.get(id)
    return group ? visibleText(group.name) : ''
  },
  matched,
  onLine,
  searching,
  safeguarding,
  open: (id) => (personId.value = id),
})
</script>

<template>
  <div class="admin-page admin-page--wide">
    <h1>{{ t('admin.org_chart.title') }}</h1>
    <p>{{ t('admin.org_chart.lead') }}</p>

    <div v-if="status === 'pending' && !data" class="org-chart" role="status">
      <span class="sr-only">{{ t('admin.directory.loading') }}</span>
      <USkeleton class="h-24 w-full" />
      <USkeleton class="h-80 w-full" />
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
      icon="i-lucide-network"
      :title="t('admin.directory.none')"
      class="mt-6"
    />
    <div v-else class="org-chart">
      <div class="org-chart__tools">
        <UFormField :label="t('admin.org_chart.search_label')" name="q" class="org-chart__search">
          <UInput
            v-model="search"
            type="search"
            icon="i-lucide-search"
            :placeholder="t('admin.org_chart.search_placeholder')"
            size="lg"
            class="w-full"
          />
        </UFormField>
        <USwitch
          v-model="showSafeguarding"
          :label="t('admin.org_chart.safeguarding')"
          size="lg"
          class="org-chart__switch"
        />
      </div>
      <p role="status" :class="searching ? 'm-0' : 'sr-only'">
        <template v-if="searching">
          {{
            matched.size > 0
              ? t('admin.org_chart.found', { count: matched.size }, matched.size)
              : t('admin.org_chart.no_match')
          }}
        </template>
      </p>
      <p v-if="showSafeguarding" class="directory-note">
        {{ t('admin.org_chart.safeguarding_note') }}
      </p>

      <section class="org-board" aria-labelledby="board-heading">
        <h2 id="board-heading">{{ t('admin.org_chart.board') }}</h2>
        <p class="m-0 text-muted">{{ t('admin.org_chart.board_lead') }}</p>
        <ul v-if="board.length > 0" class="org-board__people">
          <li v-for="person in board" :key="person.id">
            <button
              type="button"
              :class="[
                'org-person',
                'org-person--small',
                {
                  'org-person--match': matched.has(person.id),
                  'org-person--dim': searching && !onLine.has(person.id),
                  'org-person--safeguarding': safeguarding.has(person.id),
                },
              ]"
              @click="personId = person.id"
            >
              <span class="org-person__name">{{ visibleText(person.callName) }}</span>
              <span class="org-person__role">{{ person.roles.map(roleTitle).join(', ') }}</span>
              <span v-if="safeguarding.has(person.id)" class="org-person__flag">{{
                t('admin.org_chart.safeguarding_badge')
              }}</span>
              <span v-if="matched.has(person.id)" class="sr-only">{{
                t('admin.org_chart.match')
              }}</span>
            </button>
          </li>
        </ul>
        <p v-else class="m-0">{{ t('admin.org_chart.board_none') }}</p>
      </section>

      <section class="org-tree-scroll" aria-labelledby="chart-heading">
        <h2 id="chart-heading" class="sr-only">{{ t('admin.org_chart.chart_label') }}</h2>
        <ul class="org-tree org-branch">
          <AdminOrgChartItem
            v-for="item in chart"
            :key="
              item.kind === 'person' ? item.id : item.kind === 'vacancy' ? item.groupId : 'stack'
            "
            :item="item"
          />
        </ul>
      </section>
    </div>

    <AdminDirectoryProfile v-model:person-id="personId" />
  </div>
</template>
