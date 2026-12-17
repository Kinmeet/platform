<script setup lang="ts">
// One volunteer role (ADR-0020): its card, its page and "what happens after you apply", where it
// shows on the site, its application form, and deleting a draft. Needs `volunteer_roles.edit`;
// saving a listed or open role, and changing where a role shows, change the site, so they need
// `volunteer_roles.publish` and a fresh passkey. The server checks everything again, including
// the copy checks, and refuses a save made over someone else's.
import {
  ROLE_LIMITS,
  ROLE_SOURCE_LOCALE,
  ROLE_STATUSES,
  roleTextFor,
  type RoleProblem,
  type RoleStatus,
  type RoleText,
  type VolunteerRole,
} from '#shared/volunteer-roles'

interface FormState {
  id: string
  status: 'draft' | 'open' | 'closed'
  published: boolean
}
type Loaded = VolunteerRole & { form: FormState | null }

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id))

const { data, status, error, refresh } = useFetch<{
  ok: true
  mayPublish: boolean
  role: Loaded
}>(() => `/api/admin/roles/${encodeURIComponent(id.value)}`, {
  server: false,
  key: `admin:role:${id.value}`,
})
const role = computed(() => data.value?.role ?? null)
const mayPublish = computed(() => data.value?.mayPublish ?? false)
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const confirmLink = computed(
  () => `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(route.path)}`,
)

// The words being edited: a copy of what was saved, so "unsaved changes" can be told.
const words = ref<RoleText | null>(null)
const saved = ref('')
watch(
  role,
  (value) => {
    if (!value) return
    const text = structuredClone(toRaw(roleTextFor(value.content)))
    words.value = text
    saved.value = JSON.stringify(text)
  },
  { immediate: true },
)
const title = computed(() => (role.value ? visibleText(roleTextFor(role.value.content).title) : ''))
useHead({ title: () => title.value || t('admin.roles.title') })
const dirty = computed(() => words.value !== null && JSON.stringify(words.value) !== saved.value)
// Leaving with unsaved changes asks first (D3). Once the role is deleted there is nothing to keep.
const removed = ref(false)
useLeaveWarning(() => dirty.value && !removed.value, { leaveKind: 'unsaved' })

function refusalText(code: string) {
  if (code === 'step_up_required') return t('admin.roles.step_up')
  if (code === 'signed_out') return t('passkey.problem.signed_out')
  return te(`admin.roles.refusals.${code}`)
    ? t(`admin.roles.refusals.${code}`)
    : t('admin.roles.refusals.failed')
}

/** Where a problem is, in words: `page.sections.2.body` is "Section 3 text". */
function whereText(where: string) {
  const parts = where.split('.')
  let key = where.replaceAll('.', '_')
  let number = 0
  if (parts[0] === 'tags' && parts[1]) [key, number] = ['tags', +parts[1] + 1]
  if (parts[0] === 'page' && parts.length === 4) {
    const kind = { sections: 'section', glance: 'glance', next: 'next' }[parts[1] ?? '']
    if (kind) [key, number] = [`${kind}_${parts[3]}`, +(parts[2] ?? 0) + 1]
  }
  return te(`admin.roles.where.${key}`) ? t(`admin.roles.where.${key}`, { number }) : where
}
function problemText(problem: RoleProblem) {
  const where = whereText(problem.where)
  return te(`admin.roles.problem.${problem.code}`)
    ? t(`admin.roles.problem.${problem.code}`, { where })
    : t('admin.roles.refusals.invalid')
}

/**
 * The id of the field a problem is about, so the error summary can link to it and the field can
 * show it: `page.sections.2.body` is `role-sections-2-body`, and a missing list such as
 * `page.sections` points at that list's "Add" button.
 */
function fieldOf(where: string) {
  if (where === 'title' || where === 'summary') return `role-${where}`
  if (where === 'page.apply') return 'role-apply'
  const parts = where.split('.')
  if (parts[0] === 'tags' && parts[1]) return `role-tags-${parts[1]}-text`
  if (parts[0] === 'page' && parts.length === 4) return `role-${parts[1]}-${parts[2]}-${parts[3]}`
  if (parts[0] === 'page' && parts.length === 2) return `role-${parts[1]}-add`
  return 'role-title'
}

// A success goes to the polite live region and leaves focus where it is. A problem goes to the
// error summary, which takes focus and links to each field; it is not a live region, so it is
// read once, when focused.
const notice = ref('')
const trouble = ref<{
  text: string
  stepUp: boolean
  problems: RoleProblem[]
  /** The words as they were when refused, so a field's error goes once that field changes. */
  words: unknown
} | null>(null)
const summary = useTemplateRef<HTMLElement>('summary')
async function tell(text: string) {
  trouble.value = null
  notice.value = ''
  await nextTick()
  notice.value = text
}
async function complain(text: string, { stepUp = false, problems = [] as RoleProblem[] } = {}) {
  notice.value = ''
  trouble.value = { text, stepUp, problems, words: JSON.parse(JSON.stringify(words.value)) }
  await nextTick()
  summary.value?.focus()
}
async function failed(failure: unknown) {
  const code = refusalOf(failure) ?? 'failed'
  const body = (failure as { data?: { problems?: RoleProblem[] } }).data
  await complain(refusalText(code), {
    stepUp: code === 'step_up_required',
    problems: Array.isArray(body?.problems) ? body.problems : [],
  })
}
/** The value at a problem's path, such as `page.sections.2.body`, in some role words. */
function valueAt(from: unknown, where: string): unknown {
  return where
    .split('.')
    .reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], from)
}
/**
 * Whether a field still holds what was refused. Once it or its list's length changes (a part
 * added or removed moves the parts after it), its error no longer describes it, so it goes.
 */
function unchangedSinceRefused(where: string) {
  const then = trouble.value?.words
  const parts = where.split('.')
  const list = parts.slice(0, -2).join('.')
  const same = (path: string) =>
    JSON.stringify(valueAt(words.value, path)) === JSON.stringify(valueAt(then, path))
  const sameLength = (path: string) =>
    (valueAt(words.value, path) as unknown[] | undefined)?.length ===
    (valueAt(then, path) as unknown[] | undefined)?.length
  return same(where) && (!list || !Array.isArray(valueAt(then, list)) || sameLength(list))
}
/** Each field's problem, in words, keyed by the field's id, while the field is unchanged. */
const fieldErrors = computed(() => {
  const errors: Record<string, string> = {}
  for (const problem of trouble.value?.problems ?? []) {
    if (!unchangedSinceRefused(problem.where)) continue
    const field = fieldOf(problem.where)
    errors[field] ??= problemText(problem)
  }
  return errors
})
const errorsIn = (list: string) =>
  Object.fromEntries(
    Object.entries(fieldErrors.value).filter(([key]) => key.startsWith(`${list}-`)),
  )

const busy = ref<string | null>(null)
async function save() {
  if (busy.value || !role.value || !words.value) return
  busy.value = 'save'
  // Saving with Enter in a field leaves focus there; only the Save button loses it while disabled.
  const fromSave = document.activeElement?.id === 'role-save'
  try {
    await $fetch(`/api/admin/roles/${encodeURIComponent(role.value.id)}`, {
      method: 'PUT',
      body: {
        revision: role.value.revision,
        content: { ...role.value.content, [ROLE_SOURCE_LOCALE]: words.value },
      },
      retry: 0,
    })
    const live = role.value.status !== 'draft'
    await refresh()
    await tell(live ? t('admin.roles.saved_live') : t('admin.roles.saved'))
    busy.value = null
    // The button was disabled while saving, which drops focus: give it back (WCAG 2.4.3).
    if (fromSave) await focusFirst('role-save')
  } catch (failure) {
    await failed(failure)
  } finally {
    busy.value = null
  }
}

const otherStatuses = computed(() => ROLE_STATUSES.filter((value) => value !== role.value?.status))
async function setStatus(to: RoleStatus) {
  if (busy.value || !role.value) return
  if (dirty.value) {
    await complain(t('admin.roles.save_first'))
    return
  }
  busy.value = to
  const name = title.value
  try {
    await $fetch(`/api/admin/roles/${encodeURIComponent(role.value.id)}/status`, {
      method: 'POST',
      body: { revision: role.value.revision, status: to },
      retry: 0,
    })
    await refresh()
    await tell(t(`admin.roles.status_changed.${to}`, { role: name }))
    busy.value = null
    // The button pressed is gone now, so focus moves to the status heading (WCAG 2.4.3).
    await focusFirst('role-status')
  } catch (failure) {
    await failed(failure)
  } finally {
    busy.value = null
  }
}

const deleting = ref(false)
async function askDelete() {
  deleting.value = true
  await focusFirst('role-delete-confirm')
}
async function cancelDelete() {
  deleting.value = false
  await focusFirst('role-delete')
}
async function remove() {
  if (busy.value || !role.value) return
  busy.value = 'delete'
  const name = title.value
  try {
    await $fetch(`/api/admin/roles/${encodeURIComponent(role.value.id)}/delete`, {
      method: 'POST',
      retry: 0,
    })
    removed.value = true
    await navigateTo({ path: '/admin/roles', query: { deleted: name } })
  } catch (failure) {
    deleting.value = false
    await failed(failure)
  } finally {
    busy.value = null
  }
}

// One whole sentence per state, never a state's label lower-cased into another sentence (D12).
function formText(form: FormState) {
  const state = !form.published ? 'draft' : form.status === 'open' ? 'open' : 'closed'
  return t(`admin.roles.form_made.${state}`)
}
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin/roles">{{ t('admin.roles.back') }}</NuxtLink>
    </p>
    <p v-if="isLoading(status, data)" role="status">{{ t('admin.roles.loading') }}</p>
    <UAlert v-else-if="refusal" color="error" variant="subtle" :title="refusalText(refusal)">
      <template v-if="isSignedOut(refusal)" #description>
        <a :href="signInAgainLink(route.path)">{{ t('admin.sign_in_again') }}</a>
      </template>
      <template v-else-if="canTryAgain(refusal)" #actions>
        <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <template v-else-if="role && words">
      <h1>{{ title }}</h1>
      <p>
        <span class="admin-area__address">/roles/{{ role.slug }}</span>
      </p>

      <div id="role-announcement" role="status" aria-live="polite">
        <UAlert v-if="notice" color="success" variant="subtle" :title="notice" />
      </div>
      <div v-if="trouble" id="role-problems" ref="summary" tabindex="-1">
        <UAlert color="error" variant="subtle" :title="trouble.text">
          <template v-if="trouble.stepUp || trouble.problems.length > 0" #description>
            <a v-if="trouble.stepUp" :href="confirmLink">{{ t('admin.roles.confirm') }}</a>
            <template v-if="trouble.problems.length > 0">
              <p>{{ t('admin.roles.problems_title') }}</p>
              <ul class="list-disc ps-5">
                <li v-for="(problem, index) in trouble.problems" :key="index">
                  <a
                    :href="`#${fieldOf(problem.where)}`"
                    @click.prevent="focusFirst(fieldOf(problem.where))"
                    >{{ problemText(problem) }}</a
                  >
                </li>
              </ul>
            </template>
          </template>
        </UAlert>
      </div>

      <section aria-labelledby="role-status">
        <h2 id="role-status" tabindex="-1">{{ t('admin.roles.status_heading') }}</h2>
        <p>
          {{ t('admin.roles.status_now', { status: t(`admin.roles.status.${role.status}`) }) }}
          {{ t(`admin.roles.status_help.${role.status}`) }}
        </p>
        <div v-if="mayPublish" class="admin-roles__status">
          <UButton
            v-for="to in otherStatuses"
            :key="to"
            :variant="to === 'draft' ? 'outline' : 'solid'"
            :color="to === 'draft' ? 'neutral' : 'primary'"
            :loading="busy === to"
            :label="t(`admin.roles.to.${to}`)"
            @click="setStatus(to)"
          />
        </div>
      </section>

      <ClientOnly>
        <form class="admin-roles__form" novalidate @submit.prevent="save">
          <p>{{ t('admin.roles.edit_lead') }}</p>
          <section aria-labelledby="role-card">
            <h2 id="role-card">{{ t('admin.roles.card_heading') }}</h2>
            <p>{{ t('admin.roles.card_help') }}</p>
            <UFormField
              :label="t('admin.roles.title_label')"
              name="title"
              :error="fieldErrors['role-title']"
              required
            >
              <UInput
                id="role-title"
                v-model="words.title"
                :maxlength="ROLE_LIMITS.title"
                autocomplete="off"
                class="w-full"
              />
            </UFormField>
            <UFormField
              :label="t('admin.roles.summary')"
              :help="t('admin.roles.summary_help')"
              name="summary"
              :error="fieldErrors['role-summary']"
            >
              <UTextarea
                id="role-summary"
                v-model="words.summary"
                :maxlength="ROLE_LIMITS.summary"
                :rows="3"
                autoresize
                class="w-full"
              />
            </UFormField>
            <h3>{{ t('admin.roles.tags') }}</h3>
            <p>{{ t('admin.roles.tags_help') }}</p>
            <AdminRoleRepeat
              id="role-tags"
              v-model="words.tags"
              :errors="errorsIn('role-tags')"
              :fields="[
                { key: 'text', label: t('admin.roles.tag_text'), max: ROLE_LIMITS.tag },
                { key: 'paid', label: t('admin.roles.paid'), kind: 'check' },
              ]"
              :item-label="(n) => t('admin.roles.tag', { number: n })"
              :add-label="t('admin.roles.add_tag')"
              :remove-label="(n) => t('admin.roles.remove_tag', { number: n })"
              :max="ROLE_LIMITS.tags"
              :blank="() => ({ text: '', paid: false })"
            />
          </section>

          <section aria-labelledby="role-page">
            <h2 id="role-page">{{ t('admin.roles.page_heading') }}</h2>
            <p>{{ t('admin.roles.page_help') }}</p>
            <UFormField
              :label="t('admin.roles.apply')"
              :help="t('admin.roles.apply_help')"
              name="apply"
              :error="fieldErrors['role-apply']"
            >
              <UInput
                id="role-apply"
                v-model="words.page.apply"
                :maxlength="ROLE_LIMITS.apply"
                autocomplete="off"
                class="w-full"
              />
            </UFormField>
            <h3>{{ t('admin.roles.sections') }}</h3>
            <AdminRoleRepeat
              id="role-sections"
              v-model="words.page.sections"
              :errors="errorsIn('role-sections')"
              :fields="[
                { key: 'heading', label: t('admin.roles.heading'), max: ROLE_LIMITS.heading },
                { key: 'body', label: t('admin.roles.body'), kind: 'text', max: ROLE_LIMITS.body },
              ]"
              :item-label="(n) => t('admin.roles.section', { number: n })"
              :add-label="t('admin.roles.add_section')"
              :remove-label="(n) => t('admin.roles.remove_section', { number: n })"
              :max="ROLE_LIMITS.sections"
              :blank="() => ({ heading: '', body: '' })"
            />
            <h3>{{ t('admin.roles.glance') }}</h3>
            <p>{{ t('admin.roles.glance_help') }}</p>
            <AdminRoleRepeat
              id="role-glance"
              v-model="words.page.glance"
              :errors="errorsIn('role-glance')"
              :fields="[
                { key: 'label', label: t('admin.roles.label'), max: ROLE_LIMITS.label },
                {
                  key: 'value',
                  label: t('admin.roles.value'),
                  kind: 'text',
                  max: ROLE_LIMITS.value,
                },
              ]"
              :item-label="(n) => t('admin.roles.row', { number: n })"
              :add-label="t('admin.roles.add_row')"
              :remove-label="(n) => t('admin.roles.remove_row', { number: n })"
              :max="ROLE_LIMITS.glance"
              :blank="() => ({ label: '', value: '' })"
            />
            <h3>{{ t('admin.roles.next') }}</h3>
            <AdminRoleRepeat
              id="role-next"
              v-model="words.page.next"
              :errors="errorsIn('role-next')"
              :fields="[
                { key: 'title', label: t('admin.roles.step_title'), max: ROLE_LIMITS.stepTitle },
                {
                  key: 'body',
                  label: t('admin.roles.step_body'),
                  kind: 'text',
                  max: ROLE_LIMITS.stepBody,
                },
              ]"
              :item-label="(n) => t('admin.roles.step', { number: n })"
              :add-label="t('admin.roles.add_step')"
              :remove-label="(n) => t('admin.roles.remove_step', { number: n })"
              :max="ROLE_LIMITS.next"
              :blank="() => ({ title: '', body: '' })"
            />
          </section>

          <div class="admin-roles__save">
            <p v-if="dirty" class="text-sm">{{ t('admin.roles.unsaved') }}</p>
            <UButton
              id="role-save"
              type="submit"
              :loading="busy === 'save'"
              :label="busy === 'save' ? t('admin.roles.saving') : t('admin.roles.save')"
            />
          </div>
        </form>
      </ClientOnly>

      <section aria-labelledby="role-form">
        <h2 id="role-form">{{ t('admin.roles.form_heading') }}</h2>
        <template v-if="role.form">
          <p>{{ formText(role.form) }}</p>
          <NuxtLink :to="`/admin/forms/${role.form.id}`">{{
            t('admin.roles.form_open_link')
          }}</NuxtLink>
        </template>
        <template v-else>
          <p>{{ t('admin.roles.form_none', { slug: role.slug }) }}</p>
          <NuxtLink to="/admin/applications">{{ t('admin.roles.applications_link') }}</NuxtLink>
        </template>
      </section>

      <section v-if="role.status === 'draft'" aria-labelledby="role-delete-heading">
        <h2 id="role-delete-heading">{{ t('admin.roles.delete_heading') }}</h2>
        <p v-if="role.form">{{ t('admin.roles.delete_form_first') }}</p>
        <p v-else>{{ t('admin.roles.delete_help') }}</p>
        <template v-if="!role.form">
          <UButton
            v-if="!deleting"
            id="role-delete"
            color="error"
            variant="outline"
            :label="t('admin.roles.delete')"
            @click="askDelete"
          />
          <div v-else class="admin-roles__status">
            <p>{{ t('admin.roles.delete_check', { role: title }) }}</p>
            <UButton
              id="role-delete-confirm"
              color="error"
              :loading="busy === 'delete'"
              :label="t('admin.roles.delete_confirm')"
              @click="remove"
            />
            <UButton variant="outline" :label="t('admin.roles.cancel')" @click="cancelDelete" />
          </div>
        </template>
      </section>
    </template>
  </div>
</template>
