<script setup lang="ts">
// Say hello messages (the founder's choice of 16 December 2026): how many people are waiting for
// a reply and how long against the week we promise, how many we have ever replied to, when the
// next messages are deleted, and one list of the messages with who sent each. A message opens as
// a conversation beside the list. The form's state sits at the foot. Only the actions the
// person's permissions allow are offered; the server checks each one again.
interface HelloMessage {
  id: string
  callName: string | null
  preview: string | null
  receivedAt: number
  repliedAt: number | null
  deleteAfter: number
}
type Show = 'waiting' | 'replied' | 'all'
interface Overview {
  waiting: number
  kept: number
  repliedTotal: number
  oldestWaiting: number | null
  nextDeletion: { at: number; soon: number } | null
  show: Show
  messages: HelloMessage[]
  more: boolean
}
interface Loaded {
  ok: true
  forms: { id: string; slug: string; status: 'draft' | 'open' | 'closed'; liveVersion: number }[]
  form: string | null
  overview: Overview | null
  setup: string | null
  /** Whether replies go out from hello@ here (#396). */
  sending?: 'live' | 'capture' | null
  can: {
    reply: boolean
    delete: boolean
    handOver: boolean
    changeForm: boolean
    openClose: boolean
  }
}

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()
const router = useRouter()
useHead({ title: () => t('admin.areas.hello.title') })

const SHOWS: Show[] = ['waiting', 'replied', 'all']
const DAY = 24 * 60 * 60
const WEEK = 7 * DAY
const show = computed<Show>(() =>
  SHOWS.includes(route.query.show as Show) ? (route.query.show as Show) : 'waiting',
)
const asked = computed(() => (typeof route.query.form === 'string' ? route.query.form : undefined))

const { data, error, status, refresh } = useFetch<Loaded>('/api/admin/hello', {
  server: false,
  key: 'admin:hello',
  query: computed(() => ({ show: show.value, ...(asked.value ? { form: asked.value } : {}) })),
})
const loading = computed(() => status.value === 'pending' && !data.value)
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))
const overview = computed(() => data.value?.overview ?? null)
const form = computed(() => data.value?.forms.find((f) => f.id === data.value?.form) ?? null)
const others = computed(() => data.value?.forms.filter((f) => f.id !== data.value?.form) ?? [])
const address = (slug: string) => `/f/${slug}`

const dateOnly = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Europe/London' })
const shortDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Europe/London',
})
const date = (seconds: number) => dateOnly.format(new Date(seconds * 1000))
const short = (seconds: number) => shortDate.format(new Date(seconds * 1000))
// Whole days since, counted when the list was loaded.
const now = ref(Math.floor(Date.now() / 1000))
watch(data, () => (now.value = Math.floor(Date.now() / 1000)))
const daysSince = (seconds: number) => Math.max(0, Math.floor((now.value - seconds) / DAY))
const overdue = (seconds: number) => now.value - seconds > WEEK

const oldestText = computed(() => {
  const oldest = overview.value?.oldestWaiting
  if (oldest === null || oldest === undefined) return t('admin.areas.hello.nobody_waiting')
  const days = daysSince(oldest)
  return overdue(oldest)
    ? t('admin.areas.hello.overdue', { count: days })
    : t('admin.areas.hello.oldest', days)
})
const late = computed(() => {
  const oldest = overview.value?.oldestWaiting
  return oldest !== null && oldest !== undefined && overdue(oldest)
})

const tabCount = (s: Show) => {
  const o = overview.value
  if (!o) return 0
  return s === 'waiting' ? o.waiting : s === 'replied' ? o.kept - o.waiting : o.kept
}
const tabLink = (s: Show) => ({ query: { ...route.query, show: s, message: undefined } })
const nameOf = (m: HelloMessage) => m.callName ?? t('admin.areas.hello.unnamed')

// The conversation open beside the list, named in the address so a reload keeps it open.
const openId = computed(() =>
  typeof route.query.message === 'string' ? route.query.message : null,
)
const said = ref<{ tone: 'success' | 'error'; text: string; stepUp?: boolean } | null>(null)
const confirmLink = computed(
  () => `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(route.fullPath)}`,
)
function openMessage(id: string) {
  said.value = null
  void router.push({ query: { ...route.query, message: id } })
}
async function closeMessage(focusId?: string) {
  const was = openId.value
  await router.push({ query: { ...route.query, message: undefined } })
  await focusFirst(focusId ?? (was ? `hello-row-${was}` : undefined), 'hello-messages-heading')
}
// The conversation says what happened itself while it is open, as the page behind a modal panel
// is hidden from screen readers. Once a message is gone the panel closes first, so the page's
// own status can be heard, and focus goes to the list's heading (Robin, #397).
async function changed(text: string, gone: boolean) {
  if (gone) {
    await closeMessage('hello-messages-heading')
    said.value = { tone: 'success', text }
  }
  await refresh()
}

// Closing and opening the form, after a check that says what happens.
const confirming = ref(false)
const toggling = ref(false)
const toggleId = useId()
async function askToggle() {
  confirming.value = true
  await focusFirst(`${toggleId}-check`)
}
async function cancelToggle() {
  confirming.value = false
  await focusFirst(toggleId)
}
async function toggle() {
  if (!form.value || toggling.value) return
  const next = form.value.status === 'open' ? 'closed' : 'open'
  toggling.value = true
  said.value = null
  try {
    await $fetch(`/api/admin/f/${encodeURIComponent(form.value.id)}/status`, {
      method: 'POST',
      body: { status: next },
    })
    await refresh()
    said.value = {
      tone: 'success',
      text: t(next === 'open' ? 'admin.areas.hello.opened_done' : 'admin.areas.hello.closed_done'),
    }
    confirming.value = false
    await focusFirst(toggleId)
  } catch (failure) {
    // Opening and closing a form asks for a recent passkey check (Nadia, #397).
    const code = refusalOf(failure)
    said.value = {
      tone: 'error',
      text: refusalMessage(code, { t, te }, ['admin.areas.hello.refusals', BUILDER_REFUSALS]),
      stepUp: code === 'step_up_required',
    }
  } finally {
    toggling.value = false
  }
}
</script>

<template>
  <div class="admin-page hello-page">
    <h1>{{ t('admin.areas.hello.title') }}</h1>
    <p>{{ t('admin.areas.hello.lead') }}</p>

    <div role="status" class="hello-said">
      <UAlert
        v-if="said"
        :color="said.tone === 'error' ? 'error' : 'success'"
        variant="subtle"
        :title="said.text"
        class="mt-4"
      >
        <template v-if="said.stepUp" #description>
          <a :href="confirmLink">{{ t('forms.builder.publish.confirm') }}</a>
        </template>
      </UAlert>
    </div>

    <p v-if="loading" role="status" class="mt-6">{{ t('admin.areas.hello.loading') }}</p>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      class="mt-6"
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

    <section v-else-if="data && !overview" class="hello-none" aria-labelledby="hello-none">
      <h2 id="hello-none">{{ t('admin.areas.hello.none') }}</h2>
      <p>{{ t('admin.areas.hello.none_help') }}</p>
      <UButton
        v-if="data.setup"
        :to="`/admin/forms/${data.setup}`"
        :label="t('admin.areas.hello.setup')"
      />
      <p v-else>{{ t('admin.areas.hello.none_reader') }}</p>
    </section>

    <template v-else-if="data && overview && form">
      <section aria-labelledby="hello-glance" class="mt-6">
        <h2 id="hello-glance" class="sr-only">{{ t('admin.areas.hello.glance') }}</h2>
        <ul class="admin-tiles grid gap-4 sm:grid-cols-3">
          <li>
            <div class="admin-tile" :class="{ 'admin-tile--urgent': overview.waiting > 0 }">
              <span class="hello-tile__label">{{ t('admin.areas.hello.waiting_label') }}</span>
              <span class="admin-tile__count hello-tile__count--waiting">
                {{ overview.waiting }}
              </span>
              <span class="hello-tile__help" :class="{ 'hello-tile__help--late': late }">
                {{ oldestText }}
              </span>
            </div>
          </li>
          <li>
            <div class="admin-tile">
              <span class="hello-tile__label">{{ t('admin.areas.hello.replied_label') }}</span>
              <span class="admin-tile__count">{{ overview.repliedTotal }}</span>
              <span class="hello-tile__help">
                {{ t('admin.areas.hello.replied_help', overview.kept - overview.waiting) }}
              </span>
            </div>
          </li>
          <li>
            <div class="admin-tile">
              <span class="hello-tile__label">{{ t('admin.areas.hello.next_label') }}</span>
              <template v-if="overview.nextDeletion">
                <span class="hello-tile__date">{{ date(overview.nextDeletion.at) }}</span>
                <span class="hello-tile__help">
                  {{ t('admin.areas.hello.next_soon', overview.nextDeletion.soon) }}
                </span>
              </template>
              <span v-else class="hello-tile__help">{{ t('admin.areas.hello.next_none') }}</span>
            </div>
          </li>
        </ul>
      </section>

      <section aria-labelledby="hello-messages-heading" class="mt-8">
        <h2 id="hello-messages-heading" tabindex="-1">
          {{ t('admin.areas.hello.messages_heading') }}
        </h2>
        <nav :aria-label="t('admin.areas.hello.show')" class="hello-tabs">
          <NuxtLink
            v-for="s in SHOWS"
            :key="s"
            :to="tabLink(s)"
            class="hello-tab"
            :aria-current="show === s ? 'page' : undefined"
          >
            {{ t(`admin.areas.hello.tabs.${s}`) }}
            <span class="hello-tab__count">{{ tabCount(s) }}</span>
          </NuxtLink>
        </nav>

        <div id="hello-messages" tabindex="-1" class="hello-list">
          <div v-if="overview.messages.length === 0" class="hello-empty">
            <p class="hello-empty__title">{{ t(`admin.areas.hello.empty.${show}`) }}</p>
            <p>{{ t(`admin.areas.hello.empty.${show}_help`) }}</p>
          </div>
          <div v-else class="admin-table-scroll">
            <table class="forms-table hello-table">
              <thead>
                <tr>
                  <th scope="col">{{ t('admin.areas.hello.col_from') }}</th>
                  <th scope="col">{{ t('admin.areas.hello.col_message') }}</th>
                  <th scope="col">{{ t('admin.areas.hello.col_received') }}</th>
                  <th scope="col" class="hello-table__state">
                    {{ t('admin.areas.hello.col_state') }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="m in overview.messages"
                  :key="m.id"
                  :class="{ 'hello-table__row--open': openId === m.id }"
                >
                  <th scope="row">
                    <button
                      :id="`hello-row-${m.id}`"
                      type="button"
                      class="hello-table__open"
                      :aria-label="t('admin.areas.hello.open_named', { name: nameOf(m) })"
                      @click="openMessage(m.id)"
                    >
                      {{ nameOf(m) }}
                    </button>
                  </th>
                  <td class="hello-table__preview">
                    {{ m.preview ?? t('admin.areas.hello.no_preview') }}
                  </td>
                  <td class="hello-table__date">
                    <time :datetime="new Date(m.receivedAt * 1000).toISOString()">
                      {{ short(m.receivedAt) }}
                    </time>
                  </td>
                  <td class="hello-table__state">
                    <span
                      class="hello-tag"
                      :class="{
                        'hello-tag--late': m.repliedAt === null && overdue(m.receivedAt),
                        'hello-tag--done': m.repliedAt !== null,
                      }"
                    >
                      {{
                        m.repliedAt === null
                          ? t('admin.areas.hello.tag_waiting', daysSince(m.receivedAt))
                          : t('admin.areas.hello.tag_replied', { date: short(m.repliedAt) })
                      }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="overview.more" class="hello-note">
            {{
              t(
                overview.show === 'waiting'
                  ? 'admin.areas.hello.more'
                  : 'admin.areas.hello.more_older',
                {
                  count: overview.messages.length,
                },
              )
            }}
          </p>
          <p class="hello-note">{{ t('admin.areas.hello.retention_note') }}</p>
        </div>
      </section>

      <section aria-labelledby="hello-form" class="hello-form">
        <div class="hello-form__top">
          <h2 id="hello-form">
            {{
              others.length
                ? t('admin.areas.hello.form_heading_named', { address: address(form.slug) })
                : t('admin.areas.hello.form_heading')
            }}
          </h2>
          <span class="hello-form__status" :class="`hello-form__status--${form.status}`">
            {{ t(`forms.builder.status.${form.status}`) }}
          </span>
        </div>
        <p class="hello-note">
          <i18n-t keypath="admin.areas.hello.form_version" scope="global">
            <template #n>{{ form.liveVersion }}</template>
            <template #address>
              <NuxtLink :to="address(form.slug)">{{ address(form.slug) }}</NuxtLink>
            </template>
          </i18n-t>
        </p>
        <div class="hello-form__actions">
          <UButton
            v-if="data.can.changeForm"
            :to="`/admin/forms/${form.id}`"
            variant="outline"
            :label="t('admin.areas.hello.change')"
          />
          <UButton
            v-if="data.can.openClose && form.status !== 'draft' && !confirming"
            :id="toggleId"
            variant="ghost"
            :label="
              form.status === 'open' ? t('admin.areas.hello.close') : t('admin.areas.hello.open')
            "
            @click="askToggle"
          />
        </div>
        <div v-if="confirming" class="hello-check">
          <p :id="`${toggleId}-text`">
            {{
              form.status === 'open'
                ? t('admin.areas.hello.close_check')
                : t('admin.areas.hello.open_check')
            }}
          </p>
          <div class="hello-form__actions">
            <UButton
              :id="`${toggleId}-check`"
              :loading="toggling"
              :aria-describedby="`${toggleId}-text`"
              :label="
                form.status === 'open'
                  ? t('admin.areas.hello.close_yes')
                  : t('admin.areas.hello.open_yes')
              "
              @click="toggle"
            />
            <UButton variant="ghost" :label="t('admin.areas.hello.keep')" @click="cancelToggle" />
          </div>
        </div>
        <nav v-if="others.length" :aria-label="t('admin.areas.hello.other_forms')">
          <h3>{{ t('admin.areas.hello.other_forms') }}</h3>
          <ul>
            <li v-for="other in others" :key="other.id">
              <NuxtLink :to="{ query: { form: other.id } }">{{ address(other.slug) }}</NuxtLink>
            </li>
          </ul>
        </nav>
      </section>

      <AdminHelloConversation
        :form-id="form.id"
        :message-id="openId"
        :delete-after="overview.messages.find((m) => m.id === openId)?.deleteAfter ?? null"
        :can="data.can"
        :sending="data.sending ?? null"
        @close="closeMessage()"
        @changed="changed"
      />
    </template>
  </div>
</template>

<style scoped>
.hello-tile__label {
  font-weight: var(--weight-bold);
  color: var(--colour-text-muted);
}
.admin-tile .admin-tile__count {
  margin-top: var(--space-2);
}
.hello-tile__count--waiting {
  color: var(--colour-heading);
}
.hello-tile__date {
  margin-top: var(--space-3);
  font-family: var(--font-display);
  font-size: 1.5rem;
  font-weight: var(--weight-display);
}
.hello-tile__help {
  margin-top: var(--space-2);
  font-size: var(--text-small);
  color: var(--colour-text-muted);
}
.hello-tile__help--late {
  color: var(--colour-error-deep);
  font-weight: var(--weight-bold);
}

.hello-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-4);
}
.hello-tab {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--target-min);
  padding: 0 var(--space-4);
  border: var(--border-thin);
  border-color: var(--colour-rule);
  border-radius: var(--radius-pill);
  background: var(--colour-elevated);
  color: var(--colour-text);
  font-family: var(--font-display);
  font-weight: var(--weight-display);
  text-decoration: none;
}
.hello-tab:hover {
  border-color: var(--colour-outline);
  color: var(--colour-text);
}
.hello-tab[aria-current='page'] {
  border-color: var(--colour-outline);
  background: var(--colour-bark);
  color: var(--colour-cream);
}
.hello-tab__count {
  padding: 0 var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--colour-sand);
  color: var(--colour-text);
  font-variant-numeric: tabular-nums;
}
.hello-tab[aria-current='page'] .hello-tab__count {
  background: var(--colour-meadow-light);
}

.hello-list {
  margin-top: var(--space-2);
}
.hello-list:focus {
  outline: none;
}
.hello-empty {
  margin-top: var(--space-4);
  padding: var(--space-6) var(--space-5);
  border-radius: var(--radius-note);
  background: var(--colour-selected);
  text-align: center;
}
.hello-empty__title {
  font-family: var(--font-display);
  font-size: 1.375rem;
  font-weight: var(--weight-display);
  color: var(--colour-heading);
}

.hello-table {
  width: 100%;
  min-width: 40rem;
  table-layout: fixed;
}
.hello-table th:first-child {
  width: 11rem;
}
.hello-table__date {
  width: 7.5rem;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.hello-table thead .hello-table__date,
.hello-table thead th:nth-child(3) {
  width: 7.5rem;
}
.hello-table .hello-table__state {
  width: 10.5rem;
  text-align: right;
}
.hello-table tbody tr {
  border-top: 1px solid var(--colour-rule);
}
.hello-table tbody tr > * {
  border-top: 1px solid var(--colour-rule);
  vertical-align: middle;
}
.hello-table__row--open {
  background: var(--colour-selected);
}
.hello-table__open {
  display: block;
  width: 100%;
  min-height: var(--target-min);
  padding: 0;
  border: 0;
  background: none;
  color: var(--colour-link);
  font: inherit;
  font-weight: var(--weight-bold);
  text-align: left;
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 0.2em;
  cursor: pointer;
}
.hello-table__open:hover {
  color: var(--colour-link-hover);
}
.hello-table__preview {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--colour-text-muted);
}
.hello-tag {
  display: inline-block;
  padding: 0.125rem var(--space-3);
  border: var(--border-thin);
  border-radius: var(--radius-pill);
  background: var(--colour-elevated);
  font-size: var(--text-small);
  font-weight: var(--weight-bold);
  white-space: nowrap;
}
.hello-tag--late {
  border-color: var(--colour-error-deep);
  background: var(--colour-error-tint);
  color: var(--colour-error-deep);
}
.hello-tag--done {
  border-color: var(--colour-rule);
  background: var(--colour-selected);
}
.hello-note {
  margin-top: var(--space-3);
  font-size: var(--text-small);
  color: var(--colour-text-muted);
}

.hello-none {
  margin-top: var(--space-6);
  padding: var(--space-6) var(--space-5);
  border: 2px dashed var(--colour-stone);
  border-radius: var(--radius-patch);
  background: var(--colour-elevated);
  text-align: center;
}
.hello-none p {
  margin: var(--space-2) auto var(--space-4);
  max-width: 46ch;
  color: var(--colour-text-muted);
}

.hello-form {
  margin-top: var(--space-7);
  padding: var(--space-4) var(--space-5);
  border-radius: var(--radius-patch);
  background: var(--colour-sand);
}
.hello-form__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}
.hello-form__status {
  padding: 0.125rem var(--space-3);
  border: var(--border-thin);
  border-radius: var(--radius-pill);
  font-family: var(--font-display);
  font-size: var(--text-small);
  font-weight: var(--weight-display);
}
.hello-form__status--open {
  background: var(--colour-meadow-light);
}
.hello-form__status--closed {
  background: var(--colour-elevated);
}
.hello-form__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-3);
}
.hello-check {
  margin-top: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border: var(--border-thin);
  border-radius: var(--radius-field);
  background: var(--colour-elevated);
}
</style>
