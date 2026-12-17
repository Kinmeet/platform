<script setup lang="ts">
// Volunteer roles (ADR-0020): every role the site lists, drafts too, in the site's order, with
// where each shows and whether its application form is ready, and adding a new one. Needs
// `volunteer_roles.edit`, checked on the server. Moving a role that shows on the site changes the
// site, so the server asks for a fresh passkey check then.
import type { RoleStatus, VolunteerRole } from '#shared/volunteer-roles'
import { roleTextFor } from '#shared/volunteer-roles'

interface FormState {
  id: string
  status: 'draft' | 'open' | 'closed'
  published: boolean
}
type Row = VolunteerRole & { form: FormState | null }

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
useHead({ title: () => t('admin.roles.title') })

const { data, status, error, refresh } = useFetch<{ ok: true; mayPublish: boolean; roles: Row[] }>(
  '/api/admin/roles',
  { server: false, key: 'admin:roles' },
)
const roles = computed(() =>
  (data.value?.roles ?? []).map((role) => ({ ...role, title: roleTextFor(role.content).title })),
)
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const confirmLink = computed(
  () => `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(route.path)}`,
)

function refusalText(code: string) {
  if (code === 'step_up_required') return t('admin.roles.step_up')
  if (code === 'signed_out') return t('passkey.problem.signed_out')
  return te(`admin.roles.refusals.${code}`)
    ? t(`admin.roles.refusals.${code}`)
    : t('admin.roles.refusals.failed')
}

function formState(form: FormState | null) {
  if (!form) return t('admin.roles.form_state.none')
  if (!form.published) return t('admin.roles.form_state.draft')
  return t(`admin.roles.form_state.${form.status === 'open' ? 'open' : 'closed'}`)
}
const statusLabel = (value: RoleStatus) => t(`admin.roles.status.${value}`)

// A success goes to the polite live region and leaves focus where it is. A problem goes to a
// message that takes focus; it is not a live region, so it is read once, when focused. A problem
// with the new role's title or web address shows on that field too, and focus goes there.
const notice = ref('')
const trouble = ref<{ text: string; stepUp: boolean } | null>(null)
const summary = useTemplateRef<HTMLElement>('summary')
async function tell(text: string) {
  trouble.value = null
  notice.value = ''
  await nextTick()
  notice.value = text
}
async function failed(failure: unknown) {
  const code = refusalOf(failure) ?? 'failed'
  notice.value = ''
  trouble.value = { text: refusalText(code), stepUp: code === 'step_up_required' }
  await nextTick()
  summary.value?.focus()
}

// Back from deleting a role: say so once it is on screen, so it is heard, then drop it from the
// address.
const deleted = typeof route.query.deleted === 'string' ? route.query.deleted : null
onMounted(async () => {
  if (!deleted) return
  await navigateTo({ path: route.path }, { replace: true })
  await tell(t('admin.roles.deleted', { role: deleted }))
})

// Buttons stay enabled while a move saves (a second press is ignored), so focus is never lost;
// afterwards focus follows the role to its new row.
const busy = ref<string | null>(null)
async function move(role: (typeof roles.value)[number], direction: 'up' | 'down') {
  if (busy.value) return
  busy.value = role.id
  try {
    await $fetch(`/api/admin/roles/${encodeURIComponent(role.id)}/move`, {
      method: 'POST',
      body: { direction },
      retry: 0,
    })
    await refresh()
    await focusFirst(
      `move-${role.id}-${direction}`,
      `move-${role.id}-${direction === 'up' ? 'down' : 'up'}`,
    )
    await tell(t('admin.roles.moved', { role: role.title }))
  } catch (failure) {
    await failed(failure)
  } finally {
    busy.value = null
  }
}

// Adding a role, in a slide-over opened from the header (E1), like registering an app. Each
// opening starts afresh.
const adding = ref(false)
const title = ref('')
const slug = ref('')
const slugTouched = ref(false)
// The web address shows as a line until someone asks to change it, or the server refuses it (E4).
const slugEditing = ref(false)
watch(adding, (now) => {
  if (!now) return
  title.value = ''
  slug.value = ''
  slugTouched.value = false
  slugEditing.value = false
  createError.value = null
})
// The web address follows the title until someone edits it.
watch(title, (value) => {
  if (slugTouched.value) return
  slug.value = slugFrom(value).slice(0, 32).replace(/-+$/, '')
})
const slugLine = computed(() =>
  slug.value
    ? t('admin.roles.new_slug_line', { slug: slug.value })
    : t('admin.roles.new_slug_line_empty'),
)
const createError = ref<{ field: 'title' | 'slug'; text: string } | null>(null)
async function create() {
  if (busy.value) return
  busy.value = 'create'
  createError.value = null
  try {
    const made = await $fetch<{ ok: true; id: string }>('/api/admin/roles', {
      method: 'POST',
      body: { title: title.value, slug: slug.value },
      retry: 0,
    })
    adding.value = false
    await navigateTo(`/admin/roles/${made.id}`)
  } catch (failure) {
    const code = refusalOf(failure) ?? 'failed'
    const field = code.startsWith('slug_') ? 'slug' : code === 'checks_failed' ? 'title' : null
    if (!field) {
      // Said on the page, behind the panel, so the panel closes first.
      adding.value = false
      return await failed(failure)
    }
    createError.value = { field, text: refusalText(field === 'title' ? 'title_checks' : code) }
    if (field === 'slug') slugEditing.value = true
    await focusFirst(`new-role-${field}`)
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin">{{ t('admin.title') }}</NuxtLink>
    </p>
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0 max-w-3xl">
        <h1>{{ t('admin.roles.title') }}</h1>
        <p class="mt-2">{{ t('admin.roles.lead') }}</p>
      </div>
      <UButton
        v-if="data"
        icon="i-lucide-plus"
        class="shrink-0"
        :label="t('admin.roles.new_heading')"
        @click="adding = true"
      />
    </div>

    <div id="roles-announcement" role="status" aria-live="polite">
      <UAlert v-if="notice" color="success" variant="subtle" :title="notice" />
    </div>
    <div v-if="trouble" id="roles-problem" ref="summary" tabindex="-1">
      <UAlert color="error" variant="subtle" :title="trouble.text">
        <template v-if="trouble.stepUp" #description>
          <a :href="confirmLink">{{ t('admin.roles.confirm') }}</a>
        </template>
      </UAlert>
    </div>

    <section aria-labelledby="roles-list">
      <h2 id="roles-list" class="sr-only">{{ t('admin.roles.caption') }}</h2>
      <p v-if="isLoading(status, data)" role="status">{{ t('admin.roles.loading') }}</p>
      <UAlert v-else-if="refusal" color="error" variant="subtle" :title="refusalText(refusal)">
        <template v-if="isSignedOut(refusal)" #description>
          <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
        </template>
        <template v-else-if="canTryAgain(refusal)" #actions>
          <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
        </template>
      </UAlert>
      <p v-else-if="roles.length === 0">{{ t('admin.roles.none') }}</p>
      <div v-else class="admin-table-scroll">
        <table class="forms-table" data-testid="roles-table">
          <caption class="sr-only">
            {{
              t('admin.roles.caption')
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ t('admin.roles.role') }}</th>
              <th scope="col">{{ t('admin.roles.shows_as') }}</th>
              <th scope="col">{{ t('admin.roles.form') }}</th>
              <th scope="col">{{ t('admin.roles.order') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(role, index) in roles" :key="role.id">
              <th scope="row">
                <NuxtLink :to="`/admin/roles/${role.id}`">{{ visibleText(role.title) }}</NuxtLink>
                <span class="admin-area__address">/roles/{{ role.slug }}</span>
              </th>
              <td>
                <UBadge
                  :color="
                    role.status === 'open'
                      ? 'success'
                      : role.status === 'listed'
                        ? 'info'
                        : 'neutral'
                  "
                  variant="subtle"
                  :label="statusLabel(role.status)"
                />
              </td>
              <td>{{ formState(role.form) }}</td>
              <td>
                <div class="admin-roles__order">
                  <UButton
                    :id="`move-${role.id}-up`"
                    size="sm"
                    variant="outline"
                    icon="i-lucide-arrow-up"
                    :disabled="index === 0"
                    :aria-label="t('admin.roles.move_up', { role: visibleText(role.title) })"
                    @click="move(role, 'up')"
                  />
                  <UButton
                    :id="`move-${role.id}-down`"
                    size="sm"
                    variant="outline"
                    icon="i-lucide-arrow-down"
                    :disabled="index === roles.length - 1"
                    :aria-label="t('admin.roles.move_down', { role: visibleText(role.title) })"
                    @click="move(role, 'down')"
                  />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <USlideover
      v-if="data"
      v-model:open="adding"
      side="right"
      :title="t('admin.roles.new_heading')"
      :ui="{ content: 'sm:max-w-xl', title: 'text-2xl!' }"
    >
      <template #body>
        <form class="forms-new" novalidate @submit.prevent="create">
          <UFormField
            :label="t('admin.roles.new_title')"
            :help="t('admin.roles.new_title_help')"
            name="title"
            :error="createError?.field === 'title' ? createError.text : undefined"
            required
          >
            <UInput
              id="new-role-title"
              v-model="title"
              autocomplete="off"
              maxlength="80"
              class="w-full"
            />
          </UFormField>
          <AdminSlugField
            id="new-role-slug"
            v-model="slug"
            v-model:editing="slugEditing"
            :label="t('admin.roles.new_slug')"
            :help="t('admin.roles.new_slug_help')"
            :line="slugLine"
            :change-label="t('admin.roles.new_slug_change')"
            :error="createError?.field === 'slug' ? createError.text : undefined"
            :maxlength="32"
            @touched="slugTouched = true"
          />
          <UButton
            type="submit"
            :loading="busy === 'create'"
            :label="busy === 'create' ? t('admin.roles.creating') : t('admin.roles.create')"
          />
        </form>
      </template>
    </USlideover>
  </div>
</template>
