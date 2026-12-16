<script setup lang="ts">
// A form's responses (ADR-0011, #173): the list, newest first, and one response read back against
// the version it was sent on. Only the roles the form names as readers get past the server, and
// every look is audited there. From here a response moves on through the form's stages, is passed
// to safeguarding (SG6) or is deleted before its date, and every response can be exported to a
// spreadsheet file, after a check that says what the file holds. A response at a stage that asks
// for review shows its reviews, and lets its reviewers vote or mark it. Only the actions the
// reader's permissions allow are offered (#254); the server checks each one again.
import {
  RECEIVED,
  isDecision,
  movesFrom,
  stageOf,
  type Definition,
  type Transition,
} from '#shared/forms/engine'
import { hasFreeText, type FormSettings } from '#shared/forms/policy'
import type { RetentionBase } from '#shared/privacy/purposes'
import type { RoundView } from '#shared/forms/reviews'
import { backToArea, formAreaOf } from '#shared/forms/areas'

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
interface Can {
  move: boolean
  decide: boolean
  export: boolean
  delete: boolean
  handOver: boolean
}
interface Loaded {
  ok: true
  form: { id: string; slug: string }
  live: { definition: Definition; settings: FormSettings } | null
  working: { definition: Definition; settings: FormSettings } | null
}

definePageMeta({ layout: 'admin' })
// The sidebar and the top bar's trail show the area this form belongs to (#321).
const adminArea = useAdminArea()
const { t, te } = useI18n()
const route = useRoute()
const id = computed(() => String(route.params.id))
const base = computed(() => `/api/admin/f/${encodeURIComponent(id.value)}`)

const { data: form } = useFetch<Loaded>(() => base.value, {
  server: false,
  key: `admin:form:${id.value}`,
})
watch(form, (loaded) => (adminArea.value = formAreaOf(loaded)), { immediate: true })
const before = ref<string | null>(null)
// The cursors of the pages already passed, so "Newer answers" can go back one page.
const passed = ref<(string | null)[]>([])
async function older() {
  // A second press before the page loads would push the same cursor twice (Robin, #347).
  if (!list.value?.next || status.value === 'pending') return
  passed.value.push(before.value)
  before.value = list.value.next
  await focusFirst('responses-list')
}
async function newer() {
  before.value = passed.value.pop() ?? null
  await focusFirst('responses-list')
}
const {
  data: list,
  error,
  status,
  refresh,
} = useFetch<{
  ok: true
  responses: Summary[]
  total: number
  newer: number
  next: string | null
  can: Can
}>(() => `${base.value}/responses`, {
  server: false,
  // The page of the list shown: none for the newest, else the cursor of the page before (#226).
  query: computed(() => (before.value ? { before: before.value } : {})),
  key: `admin:responses:${id.value}`,
})
const can = computed<Can>(
  () =>
    list.value?.can ?? {
      move: false,
      decide: false,
      export: false,
      delete: false,
      handOver: false,
    },
)
const refusal = computed(() => (error.value ? refusalOf(error.value) : null))
// A later page can empty, for example once its last answer is deleted or handed over. Step back a
// page rather than say no answers have been received (Robin, #347).
watch(list, (got) => {
  if (got && got.responses.length === 0 && before.value) before.value = passed.value.pop() ?? null
})

useHead({
  title: () => t('forms.responses.title', { slug: form.value?.form.slug ?? '' }),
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

const open = ref<{
  response: Detail
  definition: Definition
  number: number | null
  retentionBase: RetentionBase | null
  review: RoundView | null
} | null>(null)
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

const refusalText = (code: string) =>
  refusalMessage(code, { t, te }, ['forms.responses.refusals', BUILDER_REFUSALS])

async function show(summary: Summary, focus = true) {
  opening.value = summary.id
  said.value = null
  confirmDelete.value = false
  confirmHandOver.value = false
  reason.value = ''
  try {
    const got = await $fetch<{
      ok: true
      response: Detail
      version: {
        number: number | null
        definition: Definition
        retentionBase?: RetentionBase
      } | null
      review?: RoundView | null
    }>(`${base.value}/responses/${encodeURIComponent(summary.id)}`)
    if (!got.version) throw new Error('no version')
    open.value = {
      response: got.response,
      definition: got.version.definition,
      number: got.version.number,
      retentionBase: got.version.retentionBase ?? null,
      review: got.review ?? null,
    }
    if (focus) {
      await nextTick()
      heading.value?.focus()
    }
  } catch (failure) {
    said.value = {
      tone: 'error',
      text: refusalText(refusalOf(failure) ?? 'failed'),
    }
  } finally {
    opening.value = null
  }
}

// The review queue links here with `?response=<id>`: that response opens once the list is in.
const asked = computed(() =>
  typeof route.query.response === 'string' ? route.query.response : null,
)
watch(
  () => list.value?.responses,
  (responses) => {
    const summary = asked.value ? responses?.find((r) => r.id === asked.value) : undefined
    if (summary && !open.value && opening.value === null) void show(summary)
  },
  { immediate: true },
)

const pages = computed(() =>
  open.value ? formsAnswerPages(open.value.definition, open.value.response.answers, t) : [],
)
// A decision is offered to those who may decide, any other move to those who may move.
const moves = computed<Transition[]>(() =>
  open.value
    ? movesFrom(open.value.definition, open.value.response.stage, 'staff').filter((m) =>
        isDecision(open.value!.definition, m) ? can.value.decide : can.value.move,
      )
    : [],
)
const canPass = computed(
  () => can.value.handOver && (open.value ? hasFreeText(open.value.definition) : false),
)
// Every decision needs a reason on the server, whatever its move says (Ezra, #182).
const asksReason = (m: Transition) =>
  !!open.value && (isDecision(open.value.definition, m) || m.needsReason === true)
const needsReason = computed(() => moves.value.some(asksReason))
const reasonError = ref('')
const reasonId = useId()

// The P3 event this response's keeping time counts from, which staff record here. It comes from
// the version the response was given on, as the server checks, not the form's current purpose,
// which may have changed since (Ezra, #182).
const retentionBase = computed(() => open.value?.retentionBase ?? undefined)
const decided = computed(
  () =>
    !!open.value &&
    open.value.response.moves.some((m) => {
      const kind = stageOf(open.value!.definition, m.to)?.kind
      return kind === 'approved' || kind === 'declined'
    }),
)
const told = computed(
  () => !!open.value?.response.moves.some((m) => m.transition === '@outcome_told'),
)
function record(name: 'replied' | 'outcome_told') {
  void act('event', { event: name }, t(`forms.responses.events.${name}_done`), false)
}
const historyText = (m: Detail['moves'][number]) =>
  m.transition.startsWith('@')
    ? t(`forms.responses.events.${m.transition.slice(1)}_history`, { when: at(m.at) })
    : t('forms.responses.history_item', {
        when: at(m.at),
        stage: stageName(open.value?.definition, m.to),
      })

// The checks before deleting or handing over take focus when they open and give it back when
// cancelled, and after either is done focus goes to the list (Robin, #182).
const uid = useId()
async function ask(which: 'delete' | 'hand_over') {
  if (which === 'delete') confirmDelete.value = true
  else confirmHandOver.value = true
  await focusFirst(`${uid}-${which}-check`)
}
async function cancel(which: 'delete' | 'hand_over') {
  if (which === 'delete') confirmDelete.value = false
  else confirmHandOver.value = false
  await focusFirst(`${uid}-${which}`)
}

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
    if (closes) {
      open.value = null
      await focusFirst('responses-list')
    } else {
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
async function move(transition: Transition) {
  const asks = asksReason(transition)
  reasonError.value = ''
  if (asks && reason.value.trim() === '') {
    reasonError.value = t('forms.responses.refusals.reason_needed')
    await focusFirst(reasonId)
    return
  }
  void act(
    'move',
    {
      transition: transition.key,
      ...(asks ? { reason: reason.value.trim() } : {}),
    },
    t('forms.responses.moved', { stage: stageName(open.value?.definition, transition.to) }),
    false,
  )
}
// The export: the server records it before it reads anything, and the file is made here and
// handed to the browser, so nothing about it is kept on the server (ADR-0011 phase 3d).
const confirmExport = ref(false)
const exporting = ref(false)
async function askExport() {
  confirmExport.value = true
  await focusFirst(`${uid}-export-check`)
}
async function cancelExport() {
  confirmExport.value = false
  await focusFirst(`${uid}-export`)
}
async function exportAll() {
  if (exporting.value) return
  exporting.value = true
  said.value = null
  try {
    const got = await $fetch<FormsExport & { ok: true }>(`${base.value}/responses/export`)
    const file = new Blob([formsExportCsv(got, t, at)], { type: 'text/csv;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = formsExportName(got.slug)
    link.click()
    URL.revokeObjectURL(link.href)
    confirmExport.value = false
    said.value = {
      tone: 'success',
      text: got.complete
        ? t('forms.responses.export.done', { n: got.responses.length })
        : t('forms.responses.export.partial', { n: got.responses.length }),
    }
    await focusFirst(`${uid}-export`)
  } catch (failure) {
    const code = refusalOf(failure) ?? 'failed'
    said.value = {
      tone: 'error',
      text: code === 'step_up_required' ? t('forms.responses.export.step_up') : refusalText(code),
      stepUp: code === 'step_up_required',
    }
  } finally {
    exporting.value = false
  }
}
// After a review is handed in or released, the response is read again so the panel shows what
// the server now allows; after a conflict is declared it closes, as it can't be opened again.
async function reviewed(text: string) {
  const was = open.value?.response
  const summary = was && list.value?.responses.find((r) => r.id === was.id)
  if (summary) await show(summary, false)
  said.value = { tone: 'success', text }
  // The panel is drawn again, so focus would be lost: put it on the panel's heading (Robin, #196).
  await focusFirst('response-review-heading')
}
async function conflicted(text: string) {
  open.value = null
  said.value = { tone: 'success', text }
  await focusFirst('responses-list')
}
function reviewFailed(code: string) {
  said.value = { tone: 'error', text: refusalText(code) }
}
const remove = () => act('delete', undefined, t('forms.responses.deleted'), true)
const handOver = () => act('safeguarding', undefined, t('forms.responses.handed_over'), true)
</script>

<template>
  <div class="admin-page forms-responses">
    <p>
      <NuxtLink :to="backToArea(form).to">{{ t(backToArea(form).label) }}</NuxtLink>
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
        <h2 id="responses-list" tabindex="-1">{{ t('forms.responses.list') }}</h2>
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
                {{ t('forms.responses.item', { n: (list?.total ?? 0) - (list?.newer ?? 0) - n }) }}
                · {{ at(summary.receivedAt) }}
              </span>
              <UBadge variant="subtle" :label="stageName(listDefinition, summary.stage)" />
            </button>
          </li>
        </ol>
        <nav
          v-if="list?.next || before"
          class="forms-publish__actions"
          :aria-label="t('forms.responses.pages.label')"
        >
          <p>
            {{
              t('forms.responses.pages.showing', {
                count: list?.responses.length ?? 0,
                total: list?.total ?? 0,
              })
            }}
          </p>
          <UButton
            v-if="before"
            variant="outline"
            :label="t('forms.responses.pages.newer')"
            @click="newer"
          />
          <UButton
            v-if="list?.next"
            variant="outline"
            :label="t('forms.responses.pages.older')"
            @click="older"
          />
        </nav>
        <div v-if="can.export && (list?.responses.length ?? 0) > 0" class="forms-publish__actions">
          <UButton
            v-if="!confirmExport"
            :id="`${uid}-export`"
            variant="outline"
            :label="t('forms.responses.export.button')"
            @click="askExport"
          />
          <div v-else role="group" :aria-labelledby="`${uid}-export-check`">
            <p :id="`${uid}-export-check`" tabindex="-1">
              {{ t('forms.responses.export.check') }}
            </p>
            <UButton
              :loading="exporting"
              :label="t('forms.responses.export.yes')"
              @click="exportAll"
            />
            <UButton variant="ghost" :label="t('forms.responses.cancel')" @click="cancelExport" />
          </div>
        </div>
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
            <dd>{{ visibleText(open.response.address) }}</dd>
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
              <dd>{{ visibleText(row.text) }}</dd>
            </template>
          </dl>
        </div>

        <FormsReviewPanel
          v-if="open.review"
          :key="`${open.response.id}:${open.review.mine?.at ?? ''}:${open.review.released}`"
          :review="open.review"
          :definition="open.definition"
          :path="`${base}/responses/${encodeURIComponent(open.response.id)}`"
          :at="at"
          @changed="reviewed"
          @conflicted="conflicted"
          @failed="reviewFailed"
        />

        <template v-if="open.response.moves.length">
          <h3>{{ t('forms.responses.history') }}</h3>
          <ol class="forms-publish__problems">
            <li v-for="(m, n) in open.response.moves" :key="n">
              {{ historyText(m) }}
              <template v-if="m.reason">
                {{ t('forms.responses.history_reason', { reason: visibleText(m.reason) }) }}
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
            :error="reasonError || undefined"
          >
            <UTextarea
              :id="reasonId"
              v-model="reason"
              autoresize
              class="w-full"
              @update:model-value="reasonError = ''"
            />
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

        <template
          v-if="
            can.move &&
            (retentionBase === 'replied' || (retentionBase === 'outcome_told' && decided && !told))
          "
        >
          <h3>{{ t('forms.responses.events.heading') }}</h3>
          <p class="forms-settings__note">
            {{ t(`forms.responses.events.${retentionBase}_help`) }}
          </p>
          <div class="forms-publish__actions">
            <UButton
              variant="outline"
              :disabled="busy"
              :label="t(`forms.responses.events.${retentionBase}`)"
              @click="record(retentionBase)"
            />
          </div>
        </template>

        <h3 v-if="canPass || can.delete">{{ t('forms.responses.other_actions') }}</h3>
        <div v-if="canPass || can.delete" class="forms-publish__actions">
          <template v-if="canPass">
            <UButton
              v-if="!confirmHandOver"
              :id="`${uid}-hand_over`"
              variant="outline"
              :disabled="busy"
              :label="t('forms.responses.hand_over')"
              @click="ask('hand_over')"
            />
            <div v-else role="group" :aria-labelledby="`${uid}-hand_over-check`">
              <p :id="`${uid}-hand_over-check`" tabindex="-1">
                {{ t('forms.responses.hand_over_check') }}
              </p>
              <UButton
                :loading="busy"
                :label="t('forms.responses.hand_over_yes')"
                @click="handOver"
              />
              <UButton
                variant="ghost"
                :label="t('forms.responses.cancel')"
                @click="cancel('hand_over')"
              />
            </div>
          </template>
          <template v-if="can.delete">
            <UButton
              v-if="!confirmDelete"
              :id="`${uid}-delete`"
              variant="outline"
              color="error"
              :disabled="busy"
              :label="t('forms.responses.delete')"
              @click="ask('delete')"
            />
            <div v-else role="group" :aria-labelledby="`${uid}-delete-check`">
              <p :id="`${uid}-delete-check`" tabindex="-1">
                {{ t('forms.responses.delete_check') }}
              </p>
              <UButton
                color="error"
                :loading="busy"
                :label="t('forms.responses.delete_yes')"
                @click="remove"
              />
              <UButton
                variant="ghost"
                :label="t('forms.responses.cancel')"
                @click="cancel('delete')"
              />
            </div>
          </template>
        </div>
      </section>
    </div>
  </div>
</template>
