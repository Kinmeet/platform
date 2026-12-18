<script setup lang="ts">
// The admin home (#32), as the dashboard's overview: what needs this person now. Safeguarding, for
// the lead and deputy only (#93), is a band of its own above a few numbers that each open their
// area: applications waiting for a decision (#322), the reviews waiting for this person (#196) and
// say hello messages waiting for a reply (D31). Then a few quick actions. The sidebar is the way into every other area,
// so the page doesn't list them again. What shows follows the person's permissions, and the
// server checks each one again. The numbers are counts and arrival times only, never an answer or
// a name, and none of the lists they come from is audited. The admin layout sets noindex.
definePageMeta({ layout: 'admin' })
const { t } = useI18n()

useHead({ title: () => t('admin.overview.title') })

const { data: me } = useFetch<{
  ok: true
  permissions: string[]
  safeguardingUnopened: number | 'unknown' | null
  setUpPasskey?: boolean
}>('/api/admin/me', { server: false, key: 'admin:me' })
const can = (permission: string) => me.value?.permissions.includes(permission) ?? false
// Each area follows its permission, so a failed count never hides it (Ezra, #244). People, groups
// and apps have no number here (the people list is audited); they count only towards `nothing`.
const peopleReader = computed(() => can('people.read'))
const lead = computed(() => can('safeguarding.read'))
const directory = computed(() => can('directory.read'))
const managesApps = computed(() => can('apps.manage'))
// The volunteer roles the site lists (ADR-0020), in the menu under "Website".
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
const queue = useFetch<{ ok: true; reviews: { done: boolean; receivedAt: number }[] }>(
  '/api/admin/f/reviews',
  {
    server: false,
    key: 'admin:reviews',
    immediate: false,
  },
)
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
type Counted = 'kept' | 'waiting' | 'unreplied'
const sum = (rows: Record<Counted, number>[], field: Counted) =>
  rows.reduce((total, row) => total + (row[field] ?? 0), 0)
/** The earliest of some arrival times (Unix seconds), or `null` when there are none. */
const earliest = (times: (number | null)[]) =>
  times.reduce<number | null>(
    (min, at) => (at !== null && (min === null || at < min) ? at : min),
    null,
  )

/**
 * "Oldest waiting 4 days": whole days since the oldest arrived, as one whole sentence per key.
 * The counts are read in the browser, so the clock is the browser's too. It is read once, when
 * the counts arrive: a page left open overnight keeps the earlier wording until it is reloaded.
 */
function oldestLine(at: number | null): string | null {
  if (at === null) return null
  const days = Math.floor((Date.now() / 1000 - at) / 86_400)
  return days < 1
    ? t('admin.overview.oldest_today')
    : t('admin.overview.oldest_days', { count: days }, days)
}

interface Tile {
  key: 'applications' | 'reviews' | 'hello'
  to: string
  icon: string
  count: Count
  /** A number above nothing is something to do, so it stands out from the quiet ones. */
  urgent: boolean
  /** The line at the foot: how long the oldest has waited, or that nothing does. */
  foot: string | null
  /** Its icon: a clock while something waits, a tick when nothing does. */
  footIcon: string
}
const tiles = computed<Tile[]>(() => {
  const list: Tile[] = []
  const formsCount = (area: typeof hello, field: Counted): Count =>
    area.status.value === 'idle' || area.loading.value
      ? 'loading'
      : area.error.value
        ? 'unknown'
        : sum(area.forms.value, field)
  if (forms.value) {
    const waiting = formsCount(applications, 'waiting')
    const urgent = typeof waiting === 'number' && waiting > 0
    list.push({
      key: 'applications',
      to: '/admin/applications',
      icon: 'i-lucide-clipboard-list',
      count: waiting,
      urgent,
      foot: urgent
        ? oldestLine(earliest(applications.forms.value.map((form) => form.oldestWaitingAt)))
        : waiting === 0
          ? t('admin.overview.caught_up')
          : null,
      footIcon: urgent ? 'i-lucide-clock' : 'i-lucide-circle-check',
    })
  }
  if (reviews.value) {
    const open = (queue.data.value?.reviews ?? []).filter((r) => !r.done)
    const count: Count = isLoading(queue.status.value, queue.data.value)
      ? 'loading'
      : queue.error.value
        ? 'unknown'
        : open.length
    const urgent = typeof count === 'number' && count > 0
    list.push({
      key: 'reviews',
      to: '/admin/forms/reviews',
      icon: 'i-lucide-list-checks',
      count,
      urgent,
      foot: urgent
        ? oldestLine(earliest(open.map((r) => r.receivedAt)))
        : count === 0
          ? t('admin.overview.caught_up')
          : null,
      footIcon: urgent ? 'i-lucide-clock' : 'i-lucide-circle-check',
    })
  }
  if (forms.value) {
    // Messages waiting for a reply are a to-do, like the others (D31).
    const unreplied = formsCount(hello, 'unreplied')
    const urgent = typeof unreplied === 'number' && unreplied > 0
    list.push({
      key: 'hello',
      to: '/admin/hello',
      icon: 'i-lucide-message-circle-heart',
      count: unreplied,
      urgent,
      foot: urgent
        ? oldestLine(earliest(hello.forms.value.map((form) => form.oldestUnrepliedAt ?? null)))
        : unreplied === 0
          ? t('admin.overview.caught_up')
          : null,
      footIcon: urgent ? 'i-lucide-clock' : 'i-lucide-circle-check',
    })
  }
  return list
})

/** Safeguarding, for the lead and deputy only: a band above the numbers, never one tile among them. */
const safeguarding = computed(() => {
  if (!lead.value) return null
  const unopened = me.value?.safeguardingUnopened
  const count = typeof unopened === 'number' ? unopened : null
  return {
    waiting: count !== null && count > 0,
    title:
      count === null
        ? t('admin.overview.safeguarding_unknown')
        : count > 0
          ? t('admin.overview.safeguarding_waiting', { count }, count)
          : t('admin.overview.safeguarding_none'),
  }
})

/** Quick actions in place of a second menu: the things people start most, each only if allowed. */
const actions = computed(() =>
  [
    can('people.invite') && { to: '/admin/people/new', icon: 'i-lucide-plus', key: 'add_person' },
    can('groups.manage') && {
      // Straight to the form, not the list it is started from (D16).
      to: '/admin/groups?new=1',
      icon: 'i-lucide-plus',
      key: 'create_group',
    },
    forms.value && {
      to: '/admin/applications?open=1',
      icon: 'i-lucide-clipboard-list',
      key: 'open_role',
    },
    directory.value && {
      to: '/admin/directory',
      icon: 'i-lucide-book-user',
      key: 'find_volunteer',
    },
    // Never offered to someone who already has a passkey (D33).
    me.value?.setUpPasskey && { to: '/admin/passkey', icon: 'i-lucide-key-round', key: 'passkey' },
  ].filter((item): item is { to: string; icon: string; key: string } => Boolean(item)),
)
</script>

<template>
  <div class="admin-page space-y-8">
    <div>
      <h1>{{ t('admin.overview.title') }}</h1>
      <p class="mt-2 text-muted">{{ t('admin.overview.lead') }}</p>
    </div>

    <section
      v-if="safeguarding"
      class="admin-band"
      :class="{ 'admin-band--waiting': safeguarding.waiting }"
      aria-labelledby="overview-safeguarding"
    >
      <span class="admin-band__icon" aria-hidden="true">
        <UIcon
          :name="safeguarding.waiting ? 'i-lucide-shield-alert' : 'i-lucide-shield-check'"
          class="size-6"
        />
      </span>
      <div class="admin-band__text">
        <h2 id="overview-safeguarding" class="admin-band__title">{{ safeguarding.title }}</h2>
        <p class="text-sm">{{ t('admin.overview.safeguarding_who') }}</p>
      </div>
      <NuxtLink
        to="/admin/safeguarding"
        class="button button--small"
        :class="safeguarding.waiting ? 'button--primary' : 'button--secondary'"
      >
        {{ t('admin.overview.open_safeguarding') }}
      </NuxtLink>
    </section>

    <section v-if="tiles.length" aria-labelledby="overview-needs-you">
      <h2 id="overview-needs-you" class="sr-only">{{ t('admin.overview.needs_you') }}</h2>
      <ul class="admin-tiles grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        <li v-for="tile in tiles" :key="tile.key">
          <NuxtLink :to="tile.to" class="admin-tile" :class="{ 'admin-tile--urgent': tile.urgent }">
            <span class="flex items-center gap-2">
              <UIcon :name="tile.icon" class="size-5 shrink-0" aria-hidden="true" />
              <span class="admin-tile__name">{{ t(`admin.overview.names.${tile.key}`) }}</span>
            </span>
            <span class="mt-3 block">
              <template v-if="tile.count === 'loading'">
                <span class="admin-tile__skeleton" aria-hidden="true" />
                <span class="sr-only">{{ t('admin.overview.loading') }}</span>
              </template>
              <span v-else-if="tile.count === 'unknown'" class="block text-sm text-muted">
                {{ t('admin.overview.unknown') }}
              </span>
              <template v-else>
                <span class="admin-tile__count" :class="{ 'admin-tile__count--none': !tile.count }">
                  {{ tile.count }}
                </span>
                <span class="block text-sm text-muted">
                  {{ t(`admin.overview.tiles.${tile.key}`) }}
                </span>
              </template>
            </span>
            <span v-if="tile.foot" class="admin-tile__foot">
              <UIcon :name="tile.footIcon" class="size-4 shrink-0" aria-hidden="true" />
              {{ tile.foot }}
            </span>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <section aria-labelledby="overview-quick">
      <h2 id="overview-quick">{{ t('admin.overview.quick_actions') }}</h2>
      <ul class="admin-actions mt-4">
        <li v-for="action in actions" :key="action.key">
          <NuxtLink :to="action.to" class="button button--small button--secondary">
            <UIcon :name="action.icon" class="size-5 shrink-0" aria-hidden="true" />
            {{ t(`admin.overview.actions.${action.key}`) }}
          </NuxtLink>
        </li>
      </ul>
      <!-- Not beside "nothing here for your role yet", which it would contradict (D17). -->
      <p v-if="!nothing" class="mt-4 text-sm text-muted">{{ t('admin.overview.rest_in_menu') }}</p>
    </section>
    <p v-if="nothing">{{ t('admin.nothing_yet') }}</p>
  </div>
</template>
