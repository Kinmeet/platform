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

// What the last action said, focused so a screen reader hears it.
const said = ref<{ text: string; problem: boolean; stepUp: boolean } | null>(null)
const announcement = useTemplateRef<HTMLElement>('announcement')
async function tell(text: string, { problem = false, stepUp = false } = {}) {
  said.value = { text, problem, stepUp }
  await nextTick()
  announcement.value?.focus()
}
async function failed(failure: unknown) {
  const code = refusalOf(failure) ?? 'failed'
  await tell(refusalText(code), { problem: true, stepUp: code === 'step_up_required' })
}

// Back from deleting a role: say so once, then drop it from the address.
const deleted = typeof route.query.deleted === 'string' ? route.query.deleted : null
if (deleted) {
  said.value = { text: t('admin.roles.deleted', { role: deleted }), problem: false, stepUp: false }
  onMounted(() => navigateTo({ path: route.path }, { replace: true }))
}

const busy = ref<string | null>(null)
async function move(role: (typeof roles.value)[number], direction: 'up' | 'down') {
  if (busy.value) return
  busy.value = role.id
  said.value = null
  try {
    await $fetch(`/api/admin/roles/${encodeURIComponent(role.id)}/move`, {
      method: 'POST',
      body: { direction },
      retry: 0,
    })
    await refresh()
    await tell(t('admin.roles.moved', { role: role.title }))
  } catch (failure) {
    await failed(failure)
  } finally {
    busy.value = null
  }
}

const title = ref('')
const slug = ref('')
const slugTouched = ref(false)
// The web address follows the title until someone edits it.
watch(title, (value) => {
  if (slugTouched.value) return
  slug.value = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '')
})
async function create() {
  if (busy.value) return
  busy.value = 'create'
  said.value = null
  try {
    const made = await $fetch<{ ok: true; id: string }>('/api/admin/roles', {
      method: 'POST',
      body: { title: title.value, slug: slug.value },
      retry: 0,
    })
    await navigateTo(`/admin/roles/${made.id}`)
  } catch (failure) {
    await failed(failure)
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
    <h1>{{ t('admin.roles.title') }}</h1>
    <p>{{ t('admin.roles.lead') }}</p>

    <div id="roles-announcement" ref="announcement" role="status" aria-live="polite" tabindex="-1">
      <UAlert
        v-if="said"
        :color="said.problem ? 'error' : 'success'"
        variant="subtle"
        :title="said.text"
      >
        <template v-if="said.stepUp" #description>
          <a :href="confirmLink">{{ t('admin.roles.confirm') }}</a>
        </template>
      </UAlert>
    </div>

    <section aria-labelledby="roles-list">
      <h2 id="roles-list" class="sr-only">{{ t('admin.roles.caption') }}</h2>
      <p v-if="status === 'pending' && !data" role="status">{{ t('admin.roles.loading') }}</p>
      <UAlert v-else-if="refusal" color="error" variant="subtle" :title="refusalText(refusal)">
        <template v-if="isSignedOut(refusal)" #description>
          <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
        </template>
      </UAlert>
      <p v-else-if="roles.length === 0">{{ t('admin.roles.none') }}</p>
      <table v-else class="forms-table" data-testid="roles-table">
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
                  role.status === 'open' ? 'success' : role.status === 'listed' ? 'info' : 'neutral'
                "
                variant="subtle"
                :label="statusLabel(role.status)"
              />
            </td>
            <td>{{ formState(role.form) }}</td>
            <td>
              <div class="admin-roles__order">
                <UButton
                  size="sm"
                  variant="outline"
                  icon="i-lucide-arrow-up"
                  :disabled="index === 0 || busy !== null"
                  :aria-label="t('admin.roles.move_up', { role: visibleText(role.title) })"
                  @click="move(role, 'up')"
                />
                <UButton
                  size="sm"
                  variant="outline"
                  icon="i-lucide-arrow-down"
                  :disabled="index === roles.length - 1 || busy !== null"
                  :aria-label="t('admin.roles.move_down', { role: visibleText(role.title) })"
                  @click="move(role, 'down')"
                />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section v-if="data" aria-labelledby="roles-new">
      <h2 id="roles-new">{{ t('admin.roles.new_heading') }}</h2>
      <ClientOnly>
        <form class="forms-new" novalidate @submit.prevent="create">
          <UFormField
            :label="t('admin.roles.new_title')"
            :help="t('admin.roles.new_title_help')"
            name="title"
            required
          >
            <UInput v-model="title" autocomplete="off" maxlength="80" class="w-full" />
          </UFormField>
          <UFormField
            :label="t('admin.roles.new_slug')"
            :help="t('admin.roles.new_slug_help')"
            name="slug"
            required
          >
            <UInput
              v-model.trim="slug"
              autocomplete="off"
              spellcheck="false"
              maxlength="32"
              class="w-full"
              @input="slugTouched = true"
            />
          </UFormField>
          <UButton
            type="submit"
            :loading="busy === 'create'"
            :label="busy === 'create' ? t('admin.roles.creating') : t('admin.roles.create')"
          />
        </form>
      </ClientOnly>
    </section>
  </div>
</template>
