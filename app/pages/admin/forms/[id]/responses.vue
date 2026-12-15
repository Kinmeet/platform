<script setup lang="ts">
// A form's responses (ADR-0011, #173): the list, newest first, and one response read back against
// the version it was sent on. Only the roles the form names as readers get past the server, and
// every look is audited there. From here a response moves on through the form's stages, is passed
// to safeguarding (SG6) or is deleted before its date.
import {
  RECEIVED,
  movesFrom,
  stageOf,
  type Definition,
  type Transition,
} from '#shared/forms/engine'
import { hasFreeText } from '#shared/forms/policy'

interface Summary {
  id: string
  stage: string
  receivedAt: number
  locale: string
}
interface Detail extends Summary {
  address: string | null
  answers: Record<string, unknown>
  moves: { transition: string; from: string; to: string; reason: string | null; at: number }[]
}
interface Loaded {
  ok: true
  form: { id: string; slug: string }
  live: { definition: Definition } | null
  working: { definition: Definition } | null
}

const { t, te } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id))
const base = computed(() => `/api/admin/f/${encodeURIComponent(id.value)}`)

const { data: form } = useFetch<Loaded>(() => base.value, {
  server: false,
  key: `admin:form:${id.value}`,
})
const {
  data: list,
  error,
  status,
  refresh,
} = useFetch<{ ok: true; responses: Summary[] }>(() => `${base.value}/responses`, {
  server: false,
  key: `admin:responses:${id.value}`,
})
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))

useHead({
  title: () => t('forms.responses.title', { slug: form.value?.form.slug ?? '' }),
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
})

const when = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/London',
})
const at = (seconds: number) => when.format(new Date(seconds * 1000))

// Stage names come from the version each response was sent on; the list uses the newest.
const listDefinition = computed(
  () => form.value?.live?.definition ?? form.value?.working?.definition,
)
const stageName = (def: Definition | undefined, key: string) =>
  (def && stageOf(def, key)?.name) || (key === RECEIVED ? t('forms.responses.stage_received') : key)

const open = ref<{ response: Detail; definition: Definition; number: number | null } | null>(null)
const opening = ref<string | null>(null)
const said = ref<{ tone: 'success' | 'error'; text: string; stepUp?: boolean } | null>(null)
const busy = ref(false)
const reason = ref('')
const confirmDelete = ref(false)
const confirmHandOver = ref(false)
const heading = useTemplateRef<HTMLElement>('detailHeading')
const confirmLink = computed(
  () => `/api/auth/sign-in?confirm=1&next=${encodeURIComponent(route.fullPath)}`,
)

function refusalText(code: string) {
  if (te(`forms.responses.refusals.${code}`)) return t(`forms.responses.refusals.${code}`)
  if (te(`forms.builder.refusals.${code}`)) return t(`forms.builder.refusals.${code}`)
  return t('forms.builder.refusals.failed')
}

async function show(summary: Summary) {
  opening.value = summary.id
  said.value = null
  confirmDelete.value = false
  confirmHandOver.value = false
  reason.value = ''
  try {
    const got = await $fetch<{
      ok: true
      response: Detail
      version: { number: number | null; definition: Definition } | null
    }>(`${base.value}/responses/${encodeURIComponent(summary.id)}`)
    if (!got.version) throw new Error('no version')
    open.value = {
      response: got.response,
      definition: got.version.definition,
      number: got.version.number,
    }
    await nextTick()
    heading.value?.focus()
  } catch (failure) {
    said.value = {
      tone: 'error',
      text: refusalText(refusalOf(failure) ?? 'failed'),
    }
  } finally {
    opening.value = null
  }
}

const pages = computed(() =>
  open.value ? formsAnswerPages(open.value.definition, open.value.response.answers, t) : [],
)
const moves = computed<Transition[]>(() =>
  open.value ? movesFrom(open.value.definition, open.value.response.stage, 'staff') : [],
)
const canPass = computed(() => (open.value ? hasFreeText(open.value.definition) : false))
const needsReason = computed(() => moves.value.some((m) => m.needsReason))

async function act(
  path: string,
  body: Record<string, unknown> | undefined,
  done: string,
  closes: boolean,
) {
  if (!open.value || busy.value) return
  busy.value = true
  said.value = null
  try {
    await $fetch(`${base.value}/responses/${encodeURIComponent(open.value.response.id)}/${path}`, {
      method: 'POST',
      body,
    })
    const was = open.value.response
    await refresh()
    if (closes) open.value = null
    else {
      const summary = list.value?.responses.find((r) => r.id === was.id)
      if (summary) await show(summary)
    }
    said.value = { tone: 'success', text: done }
  } catch (failure) {
    const code = refusalOf(failure) ?? 'failed'
    said.value = {
      tone: 'error',
      text: refusalText(code),
      stepUp: code === 'step_up_required',
    }
  } finally {
    busy.value = false
  }
}
function move(transition: Transition) {
  if (transition.needsReason && reason.value.trim() === '') {
    said.value = { tone: 'error', text: t('forms.responses.refusals.reason_needed') }
    return
  }
  void act(
    'move',
    {
      transition: transition.key,
      ...(transition.needsReason ? { reason: reason.value.trim() } : {}),
    },
    t('forms.responses.moved', { stage: stageName(open.value?.definition, transition.to) }),
    false,
  )
}
const remove = () => act('delete', undefined, t('forms.responses.deleted'), true)
const handOver = () => act('safeguarding', undefined, t('forms.responses.handed_over'), true)
</script>

<template>
  <div class="admin-page forms-responses">
    <p>
      <NuxtLink :to="`/admin/forms/${id}`">{{ t('forms.responses.back') }}</NuxtLink>
    </p>
    <h1>{{ t('forms.responses.title', { slug: form?.form.slug ?? '' }) }}</h1>
    <p>{{ t('forms.responses.lead') }}</p>

    <div role="status" aria-live="polite">
      <UAlert v-if="said" :color="said.tone" variant="subtle" :title="said.text">
        <template v-if="said.stepUp" #description>
          <a :href="confirmLink">{{ t('forms.builder.publish.confirm') }}</a>
        </template>
      </UAlert>
    </div>

    <p v-if="status === 'pending' && !list" role="status">{{ t('forms.fill.loading') }}</p>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      :title="refusalText(refusal ?? 'failed')"
    >
      <template #actions>
        <UButton :label="t('forms.fill.try_again')" variant="outline" @click="refresh()" />
      </template>
    </UAlert>
    <div v-else class="forms-responses__layout">
      <section aria-labelledby="responses-list">
        <h2 id="responses-list">{{ t('forms.responses.list') }}</h2>
        <p v-if="(list?.responses.length ?? 0) === 0">{{ t('forms.responses.none') }}</p>
        <ol v-else class="forms-responses__list">
          <li v-for="(summary, n) in list?.responses ?? []" :key="summary.id">
            <button
              type="button"
              class="forms-outline__pick"
              :aria-current="open?.response.id === summary.id ? 'true' : undefined"
              :aria-busy="opening === summary.id ? 'true' : undefined"
              @click="show(summary)"
            >
              <span class="forms-outline__name">
                {{ t('forms.responses.item', { n: (list?.responses.length ?? 0) - n }) }}
                · {{ at(summary.receivedAt) }}
              </span>
              <UBadge variant="subtle" :label="stageName(listDefinition, summary.stage)" />
            </button>
          </li>
        </ol>
      </section>

      <section v-if="open" class="forms-responses__detail" aria-labelledby="response-heading">
        <h2 id="response-heading" ref="detailHeading" tabindex="-1">
          {{ t('forms.responses.received', { when: at(open.response.receivedAt) }) }}
        </h2>
        <dl class="forms-publish__facts">
          <dt>{{ t('forms.responses.stage') }}</dt>
          <dd>{{ stageName(open.definition, open.response.stage) }}</dd>
          <dt>{{ t('forms.responses.version') }}</dt>
          <dd>{{ open.number === null ? '' : t('forms.builder.version', { n: open.number }) }}</dd>
          <template v-if="open.response.address">
            <dt>{{ t('forms.responses.address') }}</dt>
            <dd>{{ open.response.address }}</dd>
          </template>
        </dl>

        <p v-if="pages.length === 0">{{ t('forms.responses.no_answers') }}</p>
        <div v-for="page in pages" :key="page.id" class="forms-responses__page">
          <h3 v-if="open.definition.pages.length > 1">{{ page.title }}</h3>
          <dl class="forms-responses__answers">
            <template v-for="row in page.rows" :key="row.key">
              <dt>
                <template v-if="row.entry">{{ row.entry.name }}: </template>{{ row.label }}
              </dt>
              <dd>{{ row.text }}</dd>
            </template>
          </dl>
        </div>

        <template v-if="open.response.moves.length">
          <h3>{{ t('forms.responses.history') }}</h3>
          <ol class="forms-publish__problems">
            <li v-for="(m, n) in open.response.moves" :key="n">
              {{
                t('forms.responses.history_item', {
                  when: at(m.at),
                  stage: stageName(open.definition, m.to),
                })
              }}
              <template v-if="m.reason">
                {{ t('forms.responses.history_reason', { reason: m.reason }) }}
              </template>
            </li>
          </ol>
        </template>

        <template v-if="moves.length">
          <h3>{{ t('forms.responses.next') }}</h3>
          <UFormField
            v-if="needsReason"
            :label="t('forms.responses.reason')"
            :help="t('forms.responses.reason_help')"
          >
            <UTextarea v-model="reason" autoresize class="w-full" />
          </UFormField>
          <div class="forms-publish__actions">
            <UButton
              v-for="m in moves"
              :key="m.key"
              variant="outline"
              :disabled="busy"
              :label="m.label"
              @click="move(m)"
            />
          </div>
        </template>

        <h3>{{ t('forms.responses.other_actions') }}</h3>
        <div class="forms-publish__actions">
          <template v-if="canPass">
            <UButton
              v-if="!confirmHandOver"
              variant="outline"
              :disabled="busy"
              :label="t('forms.responses.hand_over')"
              @click="confirmHandOver = true"
            />
            <template v-else>
              <p>{{ t('forms.responses.hand_over_check') }}</p>
              <UButton
                :loading="busy"
                :label="t('forms.responses.hand_over_yes')"
                @click="handOver"
              />
              <UButton
                variant="ghost"
                :label="t('forms.responses.cancel')"
                @click="confirmHandOver = false"
              />
            </template>
          </template>
          <UButton
            v-if="!confirmDelete"
            variant="outline"
            color="error"
            :disabled="busy"
            :label="t('forms.responses.delete')"
            @click="confirmDelete = true"
          />
          <template v-else>
            <p>{{ t('forms.responses.delete_check') }}</p>
            <UButton
              color="error"
              :loading="busy"
              :label="t('forms.responses.delete_yes')"
              @click="remove"
            />
            <UButton
              variant="ghost"
              :label="t('forms.responses.cancel')"
              @click="confirmDelete = false"
            />
          </template>
        </div>
      </section>
    </div>
  </div>
</template>
