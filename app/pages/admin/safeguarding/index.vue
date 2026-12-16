<script setup lang="ts">
// The acting safeguarding lead's view (#93, plan 09.4, SG6): what has been passed to
// safeguarding, newest first, and one item opened at a time. Only the lead and deputy get past
// the server, after a passkey check in the last five minutes; opening an item is recorded in the
// audit log before it is decrypted. The decrypted text lives only in this page's memory: there is
// no copy, export, print or delete control, and nothing is cached.

interface Summary {
  id: string
  handedOverAt: number
  opened: boolean
}
interface Item {
  id: string
  sourceForm: string
  content: string
  receivedAt: number
  handedOverAt: number
  handedOverBy?: { id: string; name: string }
}

definePageMeta({ layout: 'admin' })
const { t, te } = useI18n()
const route = useRoute()

useHead({
  title: () => t('admin.safeguarding.title'),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})

const {
  data: list,
  error,
  status,
  refresh,
} = useFetch<{ ok: true; items: Summary[] }>('/api/admin/safeguarding', {
  server: false,
  key: 'admin:safeguarding',
})
const refusal = computed(() => (error.value ? (refusalOf(error.value) ?? 'failed') : null))
const confirmLink = computed(
  () => `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(route.fullPath)}`,
)

function refusalText(code: string) {
  if (code === 'step_up_required') return t('admin.safeguarding.step_up')
  return te(`admin.safeguarding.refusals.${code}`)
    ? t(`admin.safeguarding.refusals.${code}`)
    : t('admin.safeguarding.refusals.failed')
}

const when = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/London',
})
const at = (seconds: number) => when.format(new Date(seconds * 1000))

const open = ref<Item | null>(null)
const opening = ref<string | null>(null)
const said = ref<{ text: string; stepUp: boolean } | null>(null)
const heading = useTemplateRef<HTMLElement>('itemHeading')
const content = computed(() => (open.value ? safeguardingContent(open.value.content) : null))

async function show(summary: Summary) {
  // One opening at a time: each is recorded, so a second press must not send a second request.
  if (opening.value) return
  opening.value = summary.id
  said.value = null
  try {
    // Never retried: every opening is recorded, so one click is one opening.
    const got = await $fetch<{ ok: true; item: Item }>(
      `/api/admin/safeguarding/${encodeURIComponent(summary.id)}`,
      { retry: 0 },
    )
    open.value = got.item
    summary.opened = true
    await nextTick()
    heading.value?.focus()
  } catch (failure) {
    const code = refusalOf(failure) ?? 'failed'
    said.value = { text: refusalText(code), stepUp: code === 'step_up_required' }
  } finally {
    opening.value = null
  }
}
</script>

<template>
  <div class="admin-page forms-responses">
    <h1>{{ t('admin.safeguarding.title') }}</h1>
    <p>{{ t('admin.safeguarding.lead') }}</p>

    <div role="status" aria-live="polite">
      <p v-if="opening">{{ t('admin.safeguarding.opening') }}</p>
      <UAlert v-if="said" color="error" variant="subtle" :title="said.text">
        <template v-if="said.stepUp" #description>
          <a :href="confirmLink">{{ t('admin.safeguarding.confirm') }}</a>
        </template>
      </UAlert>
    </div>

    <p v-if="status === 'pending' && !list" role="status">{{ t('admin.safeguarding.loading') }}</p>
    <UAlert
      v-else-if="refusal"
      role="alert"
      color="error"
      variant="subtle"
      :title="refusalText(refusal)"
    >
      <template v-if="refusal === 'step_up_required'" #description>
        <a :href="confirmLink">{{ t('admin.safeguarding.confirm') }}</a>
      </template>
      <template v-else-if="refusal !== 'forbidden'" #actions>
        <UButton :label="t('admin.safeguarding.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <div v-else class="forms-responses__layout">
      <section aria-labelledby="safeguarding-list">
        <h2 id="safeguarding-list">{{ t('admin.safeguarding.list') }}</h2>
        <p v-if="(list?.items.length ?? 0) === 0">{{ t('admin.safeguarding.none') }}</p>
        <ol v-else class="forms-responses__list">
          <li v-for="(summary, n) in list?.items ?? []" :key="summary.id">
            <button
              type="button"
              class="forms-outline__pick"
              :aria-current="open?.id === summary.id ? 'true' : undefined"
              :disabled="opening !== null"
              @click="show(summary)"
            >
              <span class="forms-outline__name">
                {{
                  t('admin.safeguarding.item', {
                    n: (list?.items.length ?? 0) - n,
                    when: at(summary.handedOverAt),
                  })
                }}
              </span>
              <UBadge
                variant="subtle"
                :color="summary.opened ? 'neutral' : 'warning'"
                :label="
                  summary.opened ? t('admin.safeguarding.opened') : t('admin.safeguarding.new')
                "
              />
            </button>
          </li>
        </ol>
      </section>

      <section
        v-if="open && content"
        class="forms-responses__detail"
        aria-labelledby="safeguarding-item"
      >
        <h2 id="safeguarding-item" ref="itemHeading" tabindex="-1">
          {{ t('admin.safeguarding.heading', { when: at(open.handedOverAt) }) }}
        </h2>
        <dl class="forms-publish__facts">
          <template v-if="open.handedOverBy">
            <dt>{{ t('admin.safeguarding.handed_over_by') }}</dt>
            <dd>{{ visibleText(open.handedOverBy.name) }}</dd>
          </template>
          <dt>{{ t('admin.safeguarding.received') }}</dt>
          <dd>{{ at(open.receivedAt) }}</dd>
          <template v-if="content.form">
            <dt>{{ t('admin.safeguarding.form') }}</dt>
            <dd>{{ t('admin.safeguarding.form_path', { slug: content.form }) }}</dd>
          </template>
          <template v-if="content.version !== null">
            <dt>{{ t('admin.safeguarding.version') }}</dt>
            <dd>{{ content.version }}</dd>
          </template>
          <template v-if="content.address">
            <dt>{{ t('admin.safeguarding.address') }}</dt>
            <dd>{{ visibleText(content.address) }}</dd>
          </template>
        </dl>
        <template v-if="content.raw !== null">
          <h3>{{ t('admin.safeguarding.raw') }}</h3>
          <p class="whitespace-pre-wrap">{{ visibleText(content.raw) }}</p>
        </template>
        <p
          v-else-if="
            content.rows.length === 0 && content.comments.length === 0 && content.mail.length === 0
          "
        >
          {{ t('admin.safeguarding.nothing') }}
        </p>
        <dl v-else-if="content.rows.length" class="forms-responses__answers">
          <template v-for="(row, n) in content.rows" :key="n">
            <dt>{{ row.label ? visibleText(row.label) : t('admin.safeguarding.unlabelled') }}</dt>
            <dd class="whitespace-pre-wrap">{{ visibleText(row.text) }}</dd>
          </template>
        </dl>
        <template v-if="content.raw === null && content.comments.length">
          <h3>{{ t('admin.safeguarding.comments') }}</h3>
          <dl class="forms-responses__answers">
            <template v-for="(c, n) in content.comments" :key="n">
              <dt>
                {{
                  t('admin.safeguarding.comment_by', {
                    reviewer: visibleText(c.reviewer),
                    stage: visibleText(c.stage),
                  })
                }}
              </dt>
              <dd class="whitespace-pre-wrap">{{ visibleText(c.comment) }}</dd>
            </template>
          </dl>
        </template>
        <template v-if="content.raw === null && content.mail.length">
          <h3>{{ t('admin.safeguarding.mail') }}</h3>
          <dl class="forms-responses__answers">
            <template v-for="(m, n) in content.mail" :key="n">
              <dt>
                {{
                  m.at === null
                    ? t(`admin.safeguarding.mail_${m.direction}_undated`)
                    : t(`admin.safeguarding.mail_${m.direction}`, { when: at(m.at) })
                }}
              </dt>
              <dd class="whitespace-pre-wrap">{{ visibleText(m.text) }}</dd>
            </template>
          </dl>
        </template>
      </section>
    </div>
  </div>
</template>
