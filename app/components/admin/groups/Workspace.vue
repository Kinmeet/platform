<script setup lang="ts">
// The groups and teams page as one split view (#395, the founder's pick of design C1): every
// local group and team on the left, the chosen one on the right. Both `/admin/groups` and
// `/admin/groups/<id>` show it, so a group has its own address to share or come back to. On a
// phone, the list steps aside while a group is open. Reading the list needs `people.read` and
// isn't audited (counts, never people); the group itself is, as before.
import type { GroupOverview } from '~/utils/groups-admin'

const props = defineProps<{ selectedId?: string }>()
const { t } = useI18n()

const { data, status, error, refresh } = useFetch<{ ok: true; groups: GroupOverview[] }>(
  '/api/admin/groups',
  { server: false, key: 'admin:groups' },
)
const { data: me } = useFetch<{ permissions: string[] }>('/api/admin/me', {
  server: false,
  key: 'admin:me',
})
const canManage = computed(() => me.value?.permissions.includes('groups.manage') ?? false)
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))

// Kept across both addresses, so the list stays as it was when a group is opened.
const query = useState('admin:groups:query', () => '')
const filter = useState<'all' | 'local_group' | 'team'>('admin:groups:filter', () => 'all')
const filters = computed(() =>
  (['all', 'local_group', 'team'] as const).map((value) => ({
    value,
    label: t(`admin.groups.filters.${value}`),
  })),
)

const all = computed(() => data.value?.groups ?? [])
const nameOf = computed(() => new Map(all.value.map((group) => [group.id, group.name])))
const sections = computed(() => {
  const words = query.value.trim().toLocaleLowerCase('en-GB')
  const shown = all.value.filter(
    (group) =>
      (!words || group.name.toLocaleLowerCase('en-GB').includes(words)) &&
      (filter.value === 'all' || group.kind === filter.value),
  )
  return (['local_group', 'team'] as const)
    .map((kind) => {
      const rows = shown.filter((group) => group.kind === kind)
      return { kind, title: t(`admin.groups.sections.${kind}`, { count: rows.length }), rows }
    })
    .filter((section) => section.rows.length > 0)
})
const shownCount = computed(() =>
  sections.value.reduce((total, section) => total + section.rows.length, 0),
)
function insideText(group: GroupOverview) {
  const names = group.parentIds.map((id) => nameOf.value.get(id)).filter(Boolean)
  return names.length ? t('admin.groups.in_team', { names: names.join(', ') }) : ''
}

/** Back to the whole list from a search or filter that matched nothing (D8). */
async function showAll() {
  query.value = ''
  filter.value = 'all'
  // The button goes with the message, so focus moves to the search box it cleared.
  await focusFirst('groups-search')
}

const creating = ref(false)
// The overview's "Create a group" opens the form straight away (`?new=1`, D16). On a group's own
// address `new=1` means it was just made, so only the list's address reads it here.
const route = useRoute()
onMounted(() => {
  if (props.selectedId || route.query.new !== '1') return
  creating.value = true
  const { new: _, ...rest } = route.query
  void navigateTo({ path: route.path, query: rest }, { replace: true })
})

// Back to the list (the phone's link, or the browser's Back) removes the open group and whatever
// had focus in it. Focus goes to that group's row, or to the list's heading (Robin, #409).
const split = useTemplateRef<HTMLElement>('split')
watch(
  () => props.selectedId,
  async (now, before) => {
    if (now || !before) return
    await nextTick()
    const active = document.activeElement
    if (active && active !== document.body && split.value?.contains(active)) return
    const row = split.value?.querySelector<HTMLElement>(`[data-group="${CSS.escape(before)}"]`)
    if (row && row.offsetParent !== null) row.focus()
    else split.value?.querySelector<HTMLElement>('#groups-list-title')?.focus()
  },
)

// How many are shown, said only once the search or filter has changed, not on first load.
const announce = ref(false)
watch([query, filter], () => {
  announce.value = true
})
</script>

<template>
  <div ref="split" class="groups-split" :class="{ 'groups-split--open': props.selectedId }">
    <nav class="groups-list" :aria-label="t('admin.groups.title')">
      <div class="groups-list__head">
        <h1 id="groups-list-title" tabindex="-1">{{ t('admin.groups.title') }}</h1>
        <UButton
          v-if="canManage"
          icon="i-lucide-plus"
          size="sm"
          :aria-label="t('admin.groups.new_aria')"
          @click="creating = true"
        >
          {{ t('admin.groups.new_short') }}
        </UButton>
      </div>
      <div class="groups-list__tools">
        <UInput
          id="groups-search"
          v-model="query"
          type="search"
          icon="i-lucide-search"
          :placeholder="t('admin.groups.search')"
          :aria-label="t('admin.groups.search_label')"
          class="w-full"
        />
        <div class="groups-chips" role="group" :aria-label="t('admin.groups.show')">
          <button
            v-for="choice in filters"
            :key="choice.value"
            type="button"
            class="groups-chip"
            :aria-pressed="filter === choice.value"
            @click="filter = choice.value"
          >
            {{ choice.label }}
          </button>
        </div>
      </div>

      <!-- Says how many are shown as the search or filter changes (Robin, #409). -->
      <p class="sr-only" role="status">
        {{ data && announce ? t('admin.groups.shown_count', { count: shownCount }) : '' }}
      </p>
      <p v-if="isLoading(status, data)" role="status" class="groups-list__note">
        {{ t('admin.groups.loading') }}
      </p>
      <div v-else-if="refusal" role="alert" class="groups-list__note">
        <AdminPeopleRefusal :code="refusal" :retry="refresh" />
      </div>
      <p v-else-if="all.length === 0" class="groups-list__note">{{ t('admin.groups.none') }}</p>
      <div
        v-else-if="sections.length === 0"
        class="groups-list__note flex flex-col items-start gap-2"
      >
        <p>{{ t('admin.groups.no_match') }}</p>
        <UButton size="sm" variant="outline" :label="t('admin.groups.show_all')" @click="showAll" />
      </div>
      <template v-for="section in sections" :key="section.kind">
        <h2 class="groups-list__section">{{ section.title }}</h2>
        <ul class="groups-list__rows">
          <li v-for="group in section.rows" :key="group.id">
            <NuxtLink
              :to="`/admin/groups/${group.id}`"
              :data-group="group.id"
              class="groups-row"
              :aria-current="group.id === props.selectedId ? 'page' : undefined"
            >
              <UIcon
                :name="group.kind === 'team' ? 'i-lucide-users' : 'i-lucide-map-pin'"
                class="groups-row__icon size-5 shrink-0"
                aria-hidden="true"
              />
              <span class="groups-row__text">
                <span class="groups-row__name">{{ group.name }}</span>
                <span v-if="insideText(group)" class="groups-row__sub">{{
                  insideText(group)
                }}</span>
              </span>
              <span v-if="group.managerCount === 0" class="groups-badge groups-badge--warn">
                {{ t('admin.groups.no_manager') }}
              </span>
              <span class="groups-row__count">
                <span class="sr-only">{{
                  t('admin.groups.people_count', { count: group.memberCount })
                }}</span>
                <span aria-hidden="true">{{ group.memberCount }}</span>
              </span>
            </NuxtLink>
          </li>
        </ul>
      </template>
    </nav>

    <section class="groups-pane">
      <AdminGroupsDetail
        v-if="props.selectedId"
        :id="props.selectedId"
        :groups="all"
        :can-manage="canManage"
      />
      <div v-else class="groups-pane__empty">
        <UIcon name="i-lucide-tent-tree" class="size-8" aria-hidden="true" />
        <h2>{{ t('admin.groups.choose_heading') }}</h2>
        <p class="text-muted">{{ t('admin.groups.choose_help') }}</p>
      </div>
    </section>

    <AdminGroupsCreate v-if="canManage" v-model:open="creating" :groups="all" />
  </div>
</template>
