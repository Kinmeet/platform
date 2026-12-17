<script setup lang="ts">
// The reviews waiting for this person (ADR-0011 phase 3d, #173), as one table (the founder's pick
// of design option A, 16 December 2026): two tabs, waiting for you and reviewed but waiting for
// others, a filter by form when more than one form has reviews, how long each response has waited
// at its stage, and one button that opens the oldest. Every row is a response at a stage whose
// reviewer role this person holds, on a form they may read, oldest first. It names the form and
// when the response reached the stage, never an answer; opening one goes to the form's responses,
// which is audited. The tab and the form filter live in the address, so a link keeps them.
interface Waiting {
  formId: string
  slug: string
  title: string
  responseId: string
  receivedAt: number
  openedAt: number
  stage: string
  mode: 'scores' | 'vote'
  done: boolean
  released: boolean
}

definePageMeta({ layout: 'admin' })
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
// The admin layout sets noindex for every admin page.
useHead({ title: () => t('forms.responses.queue.title') })

const { data, status, error, refresh } = useFetch<{ ok: true; reviews: Waiting[] }>(
  '/api/admin/f/reviews',
  { server: false, key: 'admin:reviews' },
)
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))
const all = computed(() => data.value?.reviews ?? [])
const loading = computed(() => isLoading(status.value, data.value))

/** The tab and the form filter, read from and written to the address. */
type Show = 'waiting' | 'done'
const show = computed<Show>({
  get: () => (route.query.show === 'done' ? 'done' : 'waiting'),
  set: (value) =>
    router.replace({ query: { ...route.query, show: value === 'done' ? 'done' : undefined } }),
})
const formFilter = computed(() =>
  typeof route.query.form === 'string' && all.value.some((r) => r.formId === route.query.form)
    ? route.query.form
    : null,
)
const pickForm = (formId: string | null) =>
  router.replace({ query: { ...route.query, form: formId ?? undefined } })

const waiting = computed(() => all.value.filter((r) => !r.done))
const done = computed(() => all.value.filter((r) => r.done))
const tabs = computed(() => [
  {
    value: 'waiting',
    slot: 'rows' as const,
    label: t('forms.responses.queue.tabs.waiting', { n: waiting.value.length }),
  },
  {
    value: 'done',
    slot: 'rows' as const,
    label: t('forms.responses.queue.tabs.done', { n: done.value.length }),
  },
])

/** One filter per form that has any review here, in the order the queue first meets it. */
const forms = computed(() => {
  const seen = new Map<string, string>()
  for (const r of all.value) if (!seen.has(r.formId)) seen.set(r.formId, visibleText(r.title))
  return [...seen].map(([formId, title]) => ({ formId, title }))
})

const rows = computed(() =>
  (show.value === 'done' ? done.value : waiting.value).filter(
    (r) => formFilter.value === null || r.formId === formFilter.value,
  ),
)
/** The server sends the oldest first, so the first waiting row is the one to start with. */
const oldest = computed(() => waiting.value[0] ?? null)

const at = adminWhen
// Read once when the page opens: ages that drift by a day in a tab left open overnight are fine
// here, and a reload brings them up to date.
const now = Math.floor(Date.now() / 1000)
/** Whole days at this stage, so the column reads "Today", "1 day", "9 days". */
const daysWaiting = (r: Waiting) => Math.max(0, Math.floor((now - r.openedAt) / 86_400))
const age = (r: Waiting) => {
  const days = daysWaiting(r)
  return days === 0 ? t('forms.responses.queue.today') : t('forms.responses.queue.days', days)
}
/** How a response is reviewed, and whether its result is out: drawn in the How column, or under
 * the form name on a phone, from this one list so the two never differ. */
const badges = (r: Waiting) => [
  {
    key: 'mode',
    label: t(`forms.responses.queue.modes.${r.mode}`),
    color: r.mode === 'vote' ? ('primary' as const) : ('neutral' as const),
    variant: 'subtle' as const,
  },
  ...(r.released
    ? [
        {
          key: 'released',
          label: t('forms.responses.queue.released'),
          color: 'neutral' as const,
          variant: 'outline' as const,
        },
      ]
    : []),
]
/** A week or more is worth noticing: it is drawn bold, and the words already say how long. */
const OVERDUE_DAYS = 7

/**
 * The chosen form: the selected tint and a thicker outline, so it never relies on the tint. Marked
 * important, as Nuxt UI's outline button sets its own white background.
 */
const CHIP_ON = '!bg-(--colour-selected) inset-ring-2 inset-ring-(--colour-outline)'

const link = (r: Waiting) =>
  `/admin/forms/${encodeURIComponent(r.formId)}/responses?response=${encodeURIComponent(r.responseId)}`
</script>

<template>
  <div class="admin-page space-y-6">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1>{{ t('forms.responses.queue.title') }}</h1>
        <p class="mt-2 text-muted">{{ t('forms.responses.queue.lead') }}</p>
      </div>
      <UButton
        v-if="oldest"
        :to="link(oldest)"
        size="lg"
        :label="t('forms.responses.queue.oldest')"
      />
    </div>

    <div v-if="loading" class="space-y-3">
      <span class="sr-only" role="status">{{ t('forms.responses.queue.loading') }}</span>
      <USkeleton class="h-10 w-80 max-w-full" />
      <USkeleton class="h-64 w-full rounded-(--radius-note)" />
    </div>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      :title="
        t(
          `forms.builder.refusals.${refusal === 'forbidden' || refusal === 'signed_out' ? refusal : 'failed'}`,
        )
      "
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
      v-else-if="all.length === 0"
      icon="i-lucide-list-checks"
      :title="t('forms.responses.queue.none')"
      :description="t('forms.responses.queue.none_help')"
    />
    <template v-else>
      <UTabs
        v-model="show"
        :items="tabs"
        variant="link"
        :ui="{
          list: 'border-b border-(--colour-rule)',
          label: 'font-semibold whitespace-normal text-start',
        }"
      >
        <template #rows>
          <div
            v-if="forms.length > 1"
            class="mt-4 flex flex-wrap gap-2"
            role="group"
            :aria-label="t('forms.responses.queue.filter')"
          >
            <UButton
              size="sm"
              variant="outline"
              :aria-pressed="formFilter === null"
              :icon="formFilter === null ? 'i-lucide-check' : undefined"
              :class="{ [CHIP_ON]: formFilter === null }"
              :label="t('forms.responses.queue.all_forms')"
              @click="pickForm(null)"
            />
            <UButton
              v-for="form in forms"
              :key="form.formId"
              size="sm"
              variant="outline"
              :aria-pressed="formFilter === form.formId"
              :icon="formFilter === form.formId ? 'i-lucide-check' : undefined"
              :class="{ [CHIP_ON]: formFilter === form.formId }"
              :label="form.title"
              @click="pickForm(form.formId)"
            />
          </div>

          <p v-if="rows.length === 0" class="mt-6 text-muted">
            {{
              t(
                show === 'done'
                  ? 'forms.responses.queue.none_done'
                  : 'forms.responses.queue.none_waiting',
              )
            }}
          </p>
          <div v-else class="admin-table-scroll">
            <table class="forms-table admin-reviews__table w-full">
              <caption class="sr-only">
                {{
                  t(`forms.responses.queue.${show}`)
                }}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{{ t('forms.responses.queue.columns.form') }}</th>
                  <th scope="col" class="max-sm:hidden">
                    {{ t('forms.responses.queue.columns.how') }}
                  </th>
                  <th scope="col" class="admin-number">
                    {{ t('forms.responses.queue.columns.waiting') }}
                  </th>
                  <th scope="col" class="admin-number">
                    <span class="sr-only">{{ t('forms.responses.queue.columns.open') }}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in rows" :key="`${r.responseId} ${r.stage}`">
                  <th scope="row" class="font-normal">
                    <span class="block font-bold">{{ visibleText(r.title) }}</span>
                    <!-- A space, so the cell reads as two phrases, not one run-on word. -->
                    {{ ' ' }}
                    <span class="block text-sm text-muted">
                      {{ t('forms.responses.queue.stage_line', { stage: visibleText(r.stage) }) }}
                    </span>
                    <!-- On a phone the How column is hidden, so its words sit here instead. -->
                    <span class="mt-1 flex flex-wrap gap-2 sm:hidden">
                      <UBadge
                        v-for="badge in badges(r)"
                        :key="badge.key"
                        :variant="badge.variant"
                        :color="badge.color"
                        :label="badge.label"
                      />
                    </span>
                  </th>
                  <td class="max-sm:hidden">
                    <span class="flex flex-wrap gap-2">
                      <UBadge
                        v-for="badge in badges(r)"
                        :key="badge.key"
                        :variant="badge.variant"
                        :color="badge.color"
                        :label="badge.label"
                      />
                    </span>
                  </td>
                  <td class="admin-number">
                    <span class="block" :class="{ 'font-bold': daysWaiting(r) >= OVERDUE_DAYS }">
                      {{ age(r) }}
                    </span>
                    {{ ' ' }}
                    <span class="block text-sm text-muted max-sm:hidden">
                      {{ t('forms.responses.queue.since', { when: at(r.openedAt) }) }}
                    </span>
                  </td>
                  <td class="admin-number">
                    <NuxtLink :to="link(r)" class="font-bold">
                      {{
                        t(r.done ? 'forms.responses.queue.change' : 'forms.responses.queue.open')
                      }}
                      <span class="sr-only">
                        {{
                          t('forms.responses.queue.item', {
                            form: visibleText(r.title),
                            stage: visibleText(r.stage),
                            when: at(r.receivedAt),
                          })
                        }}
                      </span>
                    </NuxtLink>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </UTabs>
      <p class="text-sm text-muted">{{ t('forms.responses.queue.privacy') }}</p>
    </template>
  </div>
</template>
