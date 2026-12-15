<script setup lang="ts">
// The reviews waiting for this person (ADR-0011 phase 3d, #173): every response at a stage whose
// reviewer role they hold, on a form they may read, oldest first. It names the form and when each
// response arrived, never an answer; opening one goes to the form's responses, which is audited.
interface Waiting {
  formId: string
  slug: string
  title: string
  responseId: string
  receivedAt: number
  stage: string
  mode: 'scores' | 'vote'
  done: boolean
  released: boolean
}

const { t } = useI18n()
useHead({
  title: () => t('forms.responses.queue.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})

const { data, status, error, refresh } = useFetch<{ ok: true; reviews: Waiting[] }>(
  '/api/admin/f/reviews',
  { server: false, key: 'admin:reviews' },
)
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))
const waiting = computed(() => (data.value?.reviews ?? []).filter((r) => !r.done))
const done = computed(() => (data.value?.reviews ?? []).filter((r) => r.done))

const when = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/London',
})
const at = (seconds: number) => when.format(new Date(seconds * 1000))
const link = (r: Waiting) =>
  `/admin/forms/${encodeURIComponent(r.formId)}/responses?response=${encodeURIComponent(r.responseId)}`
const groups = computed(() => [
  { key: 'waiting', items: waiting.value },
  { key: 'done', items: done.value },
])
</script>

<template>
  <div class="admin-page">
    <p>
      <NuxtLink to="/admin">{{ t('admin.title') }}</NuxtLink>
    </p>
    <h1>{{ t('forms.responses.queue.title') }}</h1>
    <p>{{ t('forms.responses.queue.lead') }}</p>

    <p v-if="status === 'pending' && !data" role="status">{{ t('forms.fill.loading') }}</p>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      :title="t(`forms.builder.refusals.${refusal === 'forbidden' ? 'forbidden' : 'failed'}`)"
    >
      <template #actions>
        <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <p v-else-if="(data?.reviews.length ?? 0) === 0">{{ t('forms.responses.queue.none') }}</p>
    <template v-else>
      <section
        v-for="group in groups"
        v-show="group.items.length"
        :key="group.key"
        :aria-labelledby="`reviews-${group.key}`"
      >
        <h2 :id="`reviews-${group.key}`">{{ t(`forms.responses.queue.${group.key}`) }}</h2>
        <ul class="forms-responses__list">
          <li v-for="r in group.items" :key="r.responseId">
            <NuxtLink :to="link(r)" class="forms-outline__pick">
              <span class="forms-outline__name">
                {{
                  t('forms.responses.queue.item', {
                    form: visibleText(r.title),
                    when: at(r.receivedAt),
                  })
                }}
              </span>
              <span class="text-sm">
                {{
                  t('forms.responses.queue.stage', {
                    stage: visibleText(r.stage),
                    mode: t(`forms.responses.queue.modes.${r.mode}`),
                  })
                }}
              </span>
              <UBadge
                v-if="r.released"
                variant="subtle"
                :label="t('forms.responses.queue.released')"
              />
            </NuxtLink>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
