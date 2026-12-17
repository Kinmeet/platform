<script setup lang="ts">
// Applications (#321, the founder's option A): one row per application form, named by the
// volunteer role that shares its address (ADR-0020), with how many applications wait for a
// decision standing out from those that don't. Each row has one button, to read its applications,
// and a menu for the rest. Roles that can't take applications yet are listed below, folded away,
// and opening applications for one happens in a side panel, so the list stays the page's job.
// Counts only, never an answer; the server checks every permission again.
import type { DropdownMenuItem } from '@nuxt/ui'
import { applicationPurposes } from '#shared/forms/areas'
import type { RoleStatus } from '#shared/volunteer-roles'

interface Role {
  id: string
  slug: string
  status: RoleStatus
  title: string
}
interface Row {
  form: {
    id: string
    slug: string
    status: 'draft' | 'open' | 'closed'
    liveVersion: number | null
    kept: number
    waiting: number
    newest: number | null
  }
  role: Role | null
}

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
useHead({ title: () => t('admin.areas.applications.title') })

const { data, status, error, refresh } = useFetch<{
  ok: true
  canCreate: boolean
  canEditRoles: boolean
  rows: Row[]
  rolesWithoutForm: (Role & { takenBy: string | null })[]
}>('/api/admin/applications', { server: false, key: 'admin:applications' })
const loading = computed(() => isLoading(status.value, data.value))
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))

const rows = computed(() => data.value?.rows ?? [])
/** Forms people can answer, or could have: they have a published version. */
const published = computed(() => rows.value.filter((row) => row.form.liveVersion !== null))
/** Roles nobody can apply for yet: no form, or questions not published. */
const notYet = computed(() => [
  ...rows.value.flatMap((row) =>
    row.form.liveVersion === null && row.role
      ? [{ role: row.role, formId: row.form.id, takenBy: null }]
      : [],
  ),
  ...(data.value?.rolesWithoutForm ?? []).map((role) => ({
    role,
    formId: null,
    takenBy: role.takenBy,
  })),
])
const unnamedDrafts = computed(() =>
  rows.value.filter((row) => row.form.liveVersion === null && !row.role),
)

const nameOf = (row: Row) =>
  row.role?.title ?? t('admin.areas.applications.form_named', { address: `/f/${row.form.slug}` })
const addressOf = (row: Row) => (row.role ? `/roles/${row.role.slug}/apply` : `/f/${row.form.slug}`)

/** A form is open to the public only while its role is open too (ADR-0020). */
function stateOf(row: Row): 'open' | 'role_not_open' | 'closed' {
  if (row.form.status !== 'open') return 'closed'
  if (row.role && row.role.status !== 'open') return 'role_not_open'
  return 'open'
}

const newestOf = (row: Row) =>
  row.form.newest === null
    ? t('admin.areas.applications.no_applications')
    : t('admin.areas.applications.newest', { when: adminLongDay(row.form.newest) })

function menuFor(row: Row): DropdownMenuItem[] {
  const items: DropdownMenuItem[] = [
    {
      label: t('admin.areas.applications.change'),
      icon: 'i-lucide-list-checks',
      to: `/admin/forms/${row.form.id}`,
    },
  ]
  if (row.role && data.value?.canEditRoles)
    items.push({
      label: t('admin.areas.applications.edit_role'),
      icon: 'i-lucide-id-card',
      to: `/admin/roles/${row.role.id}`,
    })
  if (stateOf(row) === 'open')
    items.push({
      label: t('admin.areas.applications.see_page'),
      icon: 'i-lucide-eye',
      to: addressOf(row),
    })
  return items
}

// Opening applications for a role: the role first, then the kind, in a side panel.
const panelOpen = ref(false)
const chosenSlug = ref<string | undefined>(undefined)
// A role whose address another form already uses can't have an application form (ADR-0020).
const freeRoles = computed(() =>
  (data.value?.rolesWithoutForm ?? []).filter((role) => role.takenBy === null),
)
const roleItems = computed(() =>
  freeRoles.value.map((role) => ({ value: role.slug, label: role.title })),
)
function openPanel(slug?: string) {
  const [only, ...others] = freeRoles.value
  chosenSlug.value = slug ?? (only && others.length === 0 ? only.slug : undefined)
  panelOpen.value = true
}

// The overview's "Open applications for a role" opens the panel straight away (`?open=1`, D16),
// once the roles are known. Without a role to open it for, the page's own words say why. Watched
// only when asked, and only until the roles arrive.
if (route.query.open === '1') {
  const unwatchOpen = watch(
    data,
    (value) => {
      if (!value) return
      if (value.canCreate && freeRoles.value.length > 0) openPanel()
      const { open: _, ...rest } = route.query
      void navigateTo({ path: route.path, query: rest }, { replace: true })
      // Called on a later tick: with `immediate`, the handle doesn't exist on the first run yet.
      void nextTick(() => unwatchOpen())
    },
    { immediate: true },
  )
}

const notYetOpen = ref(false)
// With nothing taking applications, the roles waiting are the page's content, so they start open.
// Decided once, when the list first arrives (the fetch is client-only, so it starts empty), and
// after that the toggle is the admin's.
const unwatchFirstLoad = watch(
  data,
  (value) => {
    if (!value) return
    notYetOpen.value = published.value.length === 0
    // Called on a later tick: with `immediate`, the handle doesn't exist on the first run yet.
    void nextTick(() => unwatchFirstLoad())
  },
  { immediate: true },
)
</script>

<template>
  <div class="admin-page admin-applications">
    <div class="admin-applications__top">
      <div>
        <h1>{{ t('admin.areas.applications.title') }}</h1>
        <p>{{ t('admin.areas.applications.lead') }}</p>
      </div>
      <UButton
        v-if="data?.canCreate && freeRoles.length > 0"
        variant="outline"
        size="md"
        icon="i-lucide-plus"
        :label="t('admin.areas.applications.open')"
        @click="openPanel()"
      />
    </div>

    <p v-if="loading" role="status">{{ t('admin.areas.applications.loading') }}</p>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      :title="refusalMessage(refusal, { t, te })"
    >
      <!-- Trying again can't help once the sign-in has ended: the way on is to sign in again. -->
      <template v-if="isSignedOut(refusal)" #description>
        <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
      </template>
      <template v-else #actions>
        <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <UEmpty
      v-else-if="rows.length === 0 && notYet.length === 0"
      icon="i-lucide-clipboard-list"
      :title="t('admin.areas.applications.empty_title')"
      :description="
        t(
          data?.canEditRoles
            ? 'admin.areas.applications.empty_lead'
            : 'admin.areas.applications.empty_lead_no_roles',
        )
      "
      :actions="
        data?.canEditRoles
          ? [{ label: t('admin.areas.applications.empty_action'), to: '/admin/roles' }]
          : []
      "
      class="admin-applications__empty"
    />
    <template v-else>
      <section aria-labelledby="applications-list">
        <h2 id="applications-list">{{ t('admin.areas.applications.heading') }}</h2>
        <p v-if="published.length === 0">{{ t('admin.areas.applications.none') }}</p>
        <div v-else class="admin-table-scroll">
          <table class="forms-table admin-applications__table">
            <thead>
              <tr>
                <th scope="col">{{ t('admin.areas.applications.role') }}</th>
                <th scope="col">{{ t('admin.areas.applications.state') }}</th>
                <th scope="col" class="admin-number">
                  {{ t('admin.areas.applications.waiting') }}
                </th>
                <th scope="col" class="admin-number">{{ t('admin.areas.applications.kept') }}</th>
                <th scope="col">
                  <span class="sr-only">{{ t('admin.areas.applications.actions') }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in published" :key="row.form.id">
                <th scope="row">
                  <span class="admin-applications__name">{{ nameOf(row) }}</span>
                  <span class="admin-area__address">
                    <!-- A form with no role is already named by its address. -->
                    <template v-if="row.role">{{ addressOf(row) }} · </template>{{ newestOf(row) }}
                  </span>
                </th>
                <td>
                  <UBadge
                    :label="t(`admin.areas.applications.states.${stateOf(row)}`)"
                    variant="outline"
                    :class="`admin-applications__state admin-applications__state--${stateOf(row)}`"
                  />
                </td>
                <td class="admin-number">
                  <span v-if="row.form.waiting > 0" class="admin-applications__waiting">
                    {{ row.form.waiting }}
                  </span>
                  <span v-else class="admin-applications__none">
                    {{ t('admin.areas.applications.waiting_none') }}
                  </span>
                </td>
                <td class="admin-number">{{ row.form.kept }}</td>
                <td>
                  <div class="admin-applications__actions">
                    <UButton
                      :to="`/admin/forms/${row.form.id}/responses`"
                      variant="outline"
                      size="sm"
                      :label="t('admin.areas.applications.read')"
                      :aria-label="t('admin.areas.applications.read_named', { role: nameOf(row) })"
                    />
                    <UDropdownMenu :items="menuFor(row)" :content="{ align: 'end' }">
                      <UButton
                        icon="i-lucide-ellipsis"
                        color="neutral"
                        variant="ghost"
                        square
                        :aria-label="
                          t('admin.areas.applications.more_named', { role: nameOf(row) })
                        "
                      />
                    </UDropdownMenu>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section
        v-if="notYet.length > 0 || unnamedDrafts.length > 0"
        aria-labelledby="applications-not-yet"
        class="admin-applications__not-yet"
      >
        <h2 id="applications-not-yet">
          <UButton
            variant="link"
            color="neutral"
            :aria-expanded="notYetOpen"
            aria-controls="applications-not-yet-list"
            :trailing-icon="notYetOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
            :label="
              t('admin.areas.applications.not_yet', {
                n: notYet.length + unnamedDrafts.length,
              })
            "
            class="admin-applications__toggle"
            @click="notYetOpen = !notYetOpen"
          />
        </h2>
        <div v-show="notYetOpen" id="applications-not-yet-list">
          <p>{{ t('admin.areas.applications.not_yet_lead') }}</p>
          <ul class="admin-list">
            <li v-for="item in notYet" :key="item.role.id" class="admin-applications__item">
              <span>
                <b>{{ item.role.title }}</b>
                <span class="admin-applications__note">
                  ·
                  {{
                    item.formId
                      ? t('admin.areas.applications.unpublished')
                      : item.takenBy
                        ? t('admin.areas.applications.address_taken')
                        : t('admin.areas.applications.no_form')
                  }}
                </span>
              </span>
              <NuxtLink
                v-if="item.formId"
                :to="`/admin/forms/${item.formId}`"
                :aria-label="t('admin.areas.applications.finish_named', { role: item.role.title })"
              >
                {{ t('admin.areas.applications.finish') }}
              </NuxtLink>
              <NuxtLink
                v-else-if="item.takenBy"
                :to="`/admin/forms/${item.takenBy}`"
                :aria-label="
                  t('admin.areas.applications.see_other_named', { role: item.role.title })
                "
              >
                {{ t('admin.areas.applications.see_other') }}
              </NuxtLink>
              <UButton
                v-else-if="data?.canCreate"
                variant="link"
                :label="t('admin.areas.applications.start')"
                :aria-label="t('admin.areas.applications.start_named', { role: item.role.title })"
                @click="openPanel(item.role.slug)"
              />
            </li>
            <li v-for="row in unnamedDrafts" :key="row.form.id" class="admin-applications__item">
              <span>
                <b>{{ nameOf(row) }}</b>
                <span class="admin-applications__note">
                  · {{ t('admin.areas.applications.unpublished') }}
                </span>
              </span>
              <NuxtLink
                :to="`/admin/forms/${row.form.id}`"
                :aria-label="t('admin.areas.applications.finish_named', { role: nameOf(row) })"
              >
                {{ t('admin.areas.applications.finish') }}
              </NuxtLink>
            </li>
          </ul>
        </div>
      </section>
    </template>

    <USlideover
      v-model:open="panelOpen"
      :title="t('admin.areas.applications.open')"
      :description="t('admin.areas.applications.open_lead')"
      :ui="{ content: 'admin-applications__slideover' }"
    >
      <template #body>
        <div class="admin-applications__panel">
          <UFormField
            :label="t('admin.areas.applications.which_role')"
            :help="t('admin.areas.applications.which_role_help')"
            name="role"
            required
          >
            <USelect
              v-model="chosenSlug"
              :items="roleItems"
              :placeholder="t('forms.fill.choose')"
              class="w-full"
            />
          </UFormField>
          <template v-if="chosenSlug">
            <p class="admin-applications__note">
              {{ t('admin.areas.applications.address', { slug: chosenSlug }) }}
            </p>
            <FormsBuilderNew
              :key="chosenSlug"
              :purposes="applicationPurposes"
              :fixed-slug="chosenSlug"
              :purpose-label="t('admin.areas.applications.purpose')"
              :purpose-help="t('admin.areas.applications.purpose_help')"
              :purpose-missing="t('admin.areas.applications.purpose_missing')"
            />
          </template>
        </div>
      </template>
    </USlideover>
  </div>
</template>
