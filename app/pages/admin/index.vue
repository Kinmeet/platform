<script setup lang="ts">
// The admin home (#32), as the dashboard's overview: what needs this person now, as a few numbers
// that each open their area, then the way into every other area they may use. Which areas show
// follows the person's permissions, and the server checks each one again. Today that is say hello
// messages and applications (#322), the reviews waiting for this person, and, for the safeguarding
// lead and deputy only, what has been passed to safeguarding, with how many items nobody has opened
// yet (#93), people and groups (#230), the directory (#234), and, for whoever manages them, the apps
// that sign people in through the platform (#233). The numbers are counts only, never an answer or
// a name, and none of the lists they come from is audited. The admin layout sets noindex.
definePageMeta({ layout: 'admin' })
const { t } = useI18n()

useHead({ title: () => t('admin.title') })

const { data: me } = useFetch<{
  ok: true
  permissions: string[]
  safeguardingUnopened: number | 'unknown' | null
}>('/api/admin/me', { server: false, key: 'admin:me' })
const can = (permission: string) => me.value?.permissions.includes(permission) ?? false
// The link follows the permission, so a failed count never hides it (Ezra, #244).
// People and groups (#230): shown to the roles that can read them; the server checks again.
const peopleReader = computed(() => can('people.read'))
const lead = computed(() => can('safeguarding.read'))
const directory = computed(() => can('directory.read'))
const managesApps = computed(() => can('apps.manage'))
// The volunteer roles the site lists (ADR-0020).
const volunteerRoles = computed(() => can('volunteer_roles.edit'))
// Say hello and applications read the forms list, which needs `forms.edit`, so their links follow
// it too, rather than ending at a refusal (Theo, #322). The central team's read-only say hello
// view is its own ticket (#325).
const forms = computed(() => can('forms.edit'))
// The reviews waiting for this person follow `submissions.read`, as their route does (#196).
const reviews = computed(() => can('submissions.read'))
const nothing = computed(
  () =>
    me.value !== undefined &&
    me.value !== null &&
    !forms.value &&
    !lead.value &&
    !reviews.value &&
    !peopleReader.value &&
    !managesApps.value &&
    !volunteerRoles.value &&
    !directory.value,
)

// The counts, read only once the permission is known, so nobody is sent a refusal.
const hello = useAreaForms('hello', { immediate: false })
const applications = useAreaForms('applications', { immediate: false })
const queue = useFetch<{ ok: true; reviews: { done: boolean }[] }>('/api/admin/f/reviews', {
  server: false,
  key: 'admin:reviews',
  immediate: false,
})
watch(
  me,
  (loaded) => {
    if (!loaded) return
    if (forms.value) hello.refresh()
    if (reviews.value) queue.execute()
  },
  { immediate: true },
)

type Count = number | 'loading' | 'unknown'
const sum = (rows: { kept: number; waiting: number }[], field: 'kept' | 'waiting') =>
  rows.reduce((total, row) => total + row[field], 0)

interface Tile {
  key: 'hello' | 'applications' | 'reviews' | 'safeguarding'
  to: string
  icon: string
  count: Count
  /** A number above nothing is something to do, so it stands out from the quiet ones. */
  urgent: boolean
}
const tiles = computed<Tile[]>(() => {
  const list: Tile[] = []
  if (forms.value) {
    const count = (area: typeof hello, field: 'kept' | 'waiting'): Count =>
      area.status.value === 'idle' || area.loading.value
        ? 'loading'
        : area.error.value
          ? 'unknown'
          : sum(area.forms.value, field)
    const kept = count(hello, 'kept')
    const waiting = count(applications, 'waiting')
    list.push(
      {
        key: 'hello',
        to: '/admin/hello',
        icon: 'i-lucide-message-circle-heart',
        count: kept,
        urgent: false,
      },
      {
        key: 'applications',
        to: '/admin/applications',
        icon: 'i-lucide-clipboard-list',
        count: waiting,
        urgent: typeof waiting === 'number' && waiting > 0,
      },
    )
  }
  if (reviews.value) {
    const count: Count =
      queue.status.value === 'pending' || queue.status.value === 'idle'
        ? 'loading'
        : queue.error.value
          ? 'unknown'
          : (queue.data.value?.reviews ?? []).filter((r) => !r.done).length
    list.push({
      key: 'reviews',
      to: '/admin/forms/reviews',
      icon: 'i-lucide-list-checks',
      count,
      urgent: typeof count === 'number' && count > 0,
    })
  }
  if (lead.value) {
    const unopened = me.value?.safeguardingUnopened
    const count: Count = typeof unopened === 'number' ? unopened : 'unknown'
    list.push({
      key: 'safeguarding',
      to: '/admin/safeguarding',
      icon: 'i-lucide-shield-check',
      count,
      urgent: typeof count === 'number' && count > 0,
    })
  }
  return list
})

/** The other areas: a name, what it is for and an icon, as a list rather than numbers. */
const others = computed(() =>
  [
    peopleReader.value && { to: '/admin/people', icon: 'i-lucide-users', key: 'people' },
    peopleReader.value && { to: '/admin/groups', icon: 'i-lucide-tent-tree', key: 'groups' },
    directory.value && { to: '/admin/directory', icon: 'i-lucide-book-user', key: 'directory' },
    volunteerRoles.value && { to: '/admin/roles', icon: 'i-lucide-id-card', key: 'roles' },
    managesApps.value && { to: '/admin/apps', icon: 'i-lucide-app-window', key: 'apps' },
    { to: '/admin/passkey', icon: 'i-lucide-key-round', key: 'passkey' },
  ].filter((item): item is { to: string; icon: string; key: string } => Boolean(item)),
)
</script>

<template>
  <div class="admin-page space-y-8">
    <div>
      <h1>{{ t('admin.overview.title') }}</h1>
      <p class="mt-2 text-muted">{{ t('admin.overview.lead') }}</p>
    </div>

    <section v-if="tiles.length" aria-labelledby="overview-needs-you">
      <h2 id="overview-needs-you" class="sr-only">{{ t('admin.overview.needs_you') }}</h2>
      <ul class="admin-tiles grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <li v-for="tile in tiles" :key="tile.key">
          <NuxtLink :to="tile.to" class="admin-tile" :class="{ 'admin-tile--urgent': tile.urgent }">
            <span class="flex items-center gap-2">
              <UIcon :name="tile.icon" class="size-5 shrink-0" aria-hidden="true" />
              <span class="admin-tile__name">{{ t(`admin.${tile.key}_link`) }}</span>
            </span>
            <span class="mt-4 block">
              <template v-if="tile.count === 'loading'">
                <USkeleton class="h-10 w-12" />
                <span class="sr-only">{{ t('admin.overview.loading') }}</span>
              </template>
              <span v-else-if="tile.count === 'unknown'" class="block text-sm text-muted">
                {{
                  tile.key === 'safeguarding'
                    ? t('admin.safeguarding_unknown')
                    : t('admin.overview.unknown')
                }}
              </span>
              <span v-else class="admin-tile__count">{{ tile.count }}</span>
              <span v-if="tile.count !== 'unknown'" class="block text-sm text-muted">
                {{ t(`admin.overview.tiles.${tile.key}`) }}
              </span>
            </span>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <section aria-labelledby="overview-everything-else">
      <h2 id="overview-everything-else">{{ t('admin.overview.everything_else') }}</h2>
      <ul class="admin-list mt-4">
        <li v-for="item in others" :key="item.key">
          <NuxtLink :to="item.to" class="admin-list__row">
            <span class="admin-list__icon" aria-hidden="true">
              <UIcon :name="item.icon" class="size-5" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="admin-list__name">{{ t(`admin.${item.key}_link`) }}</span>
              <span class="block text-sm text-muted">{{ t(`admin.${item.key}_help`) }}</span>
            </span>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-5 shrink-0 text-muted"
              aria-hidden="true"
            />
          </NuxtLink>
        </li>
      </ul>
    </section>
    <p v-if="nothing">{{ t('admin.nothing_yet') }}</p>
  </div>
</template>
