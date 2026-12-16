<script setup lang="ts">
// A form's responses (ADR-0011, #173), redesigned as a table or a board with one slide-over
// reader (#387; the founder's dashboard-wide choice that details open in a slide-over). The table
// is filtered by the stage tiles above it; the board shows a column per stage and moves a response
// on when its card is dropped on another stage. Either way a response opens in the slide-over,
// read back against the version it was sent on, with its next step pinned at the foot. The view,
// the stage and the open response are in the address, so a link opens the same thing.
//
// Only the roles the form names as readers get past the server, and every look is audited there.
// From the reader a response moves on through the form's stages, is passed to safeguarding (SG6)
// or is deleted before its date, and every response can be exported to a spreadsheet file, after a
// check that says what the file holds. A response at a stage that asks for review shows its
// reviews, and lets its reviewers vote or mark it. Only the actions the reader's permissions allow
// are offered (#254); the server checks each one again.
import {
  RECEIVED,
  isDecision,
  movesFrom,
  stageOf,
  workflowOf,
  type Definition,
  type StageKind,
  type Transition,
} from '#shared/forms/engine'
import { hasFreeText, type FormSettings } from '#shared/forms/policy'
import type { RetentionBase } from '#shared/privacy/purposes'
import type { RoundView } from '#shared/forms/reviews'
import { backToArea, formAreaOf } from '#shared/forms/areas'
import type { BoardColumn } from '~/components/forms/FormsResponsesBoard.vue'

interface Summary {
  id: string
  stage: string
  versionId: string
  receivedAt: number
  locale: string
  number: number
  deleteAfter: number
}
interface Detail {
  id: string
  stage: string
  receivedAt: number
  locale: string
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
  live: { id: string; definition: Definition; settings: FormSettings } | null
  working: { definition: Definition; settings: FormSettings } | null
}

definePageMeta({ layout: 'admin' })
// The sidebar and the top bar's trail show the area this form belongs to (#321).
const adminArea = useAdminArea()
const { t, te } = useI18n()
const route = useRoute()
const router = useRouter()
const id = computed(() => String(route.params.id))
const base = computed(() => `/api/admin/f/${encodeURIComponent(id.value)}`)

const { data: form } = useFetch<Loaded>(() => base.value, {
  server: false,
  key: `admin:form:${id.value}`,
})
watch(form, (loaded) => (adminArea.value = formAreaOf(loaded)), { immediate: true })

// ---- what the address says: the view, the stage shown in the table, the open response ----
const queryText = (name: string) =>
  typeof route.query[name] === 'string' ? (route.query[name] as string) : null
const view = computed<'table' | 'board'>(() => (queryText('view') === 'board' ? 'board' : 'table'))
// A stage key as the server accepts one; anything else in the address is no filter (Nadia, #403).
const STAGE_KEY = /^[A-Za-z0-9_-]{1,64}$/
const stageFilter = computed(() => {
  const asked = view.value === 'table' ? queryText('stage') : null
  return asked && STAGE_KEY.test(asked) ? asked : null
})
const asked = computed(() => queryText('response'))
function setQuery(changes: Record<string, string | null>) {
  const query = Object.fromEntries(
    Object.entries({ ...route.query, ...changes }).filter(([, value]) => value !== null),
  )
  void router.replace({ query })
}

const before = ref<string | null>(null)
// The cursors of the pages already passed, so "Newer answers" can go back one page.
const passed = ref<(string | null)[]>([])
watch(stageFilter, () => {
  before.value = null
  passed.value = []
})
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
  stages: Record<string, number>
  next: string | null
  can: Can
}>(() => `${base.value}/responses`, {
  server: false,
  // The page of the list shown: none for the newest, else the cursor of the page before (#226).
  query: computed(() => ({
    ...(before.value ? { before: before.value } : {}),
    ...(stageFilter.value ? { stage: stageFilter.value } : {}),
  })),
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

// The form's own name heads the page; its address is in the lead. Until it loads, the address.
const listDefinition = computed(
  () => form.value?.live?.definition ?? form.value?.working?.definition,
)
const formName = computed(
  () =>
    listDefinition.value?.presentation?.title?.trim() ||
    t('forms.responses.title', { slug: form.value?.form.slug ?? '' }),
)
useHead({ title: () => t('forms.responses.page_title', { name: formName.value }) })

const when = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/London',
})
const short = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/London',
})
const dayOnly = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Europe/London' })
const at = (seconds: number) => when.format(new Date(seconds * 1000))
const atShort = (seconds: number) => short.format(new Date(seconds * 1000))
const day = (seconds: number) => dayOnly.format(new Date(seconds * 1000))

// Stage names come from the version each response was sent on; the list uses the newest.
const stageName = (def: Definition | undefined, key: string) =>
  (def && stageOf(def, key)?.name) || (key === RECEIVED ? t('forms.responses.stage_received') : key)
// Every stage of the newest version, then any stage responses still sit at that it no longer
// has (a response kept from before the stages changed), so none is left without a tile or column.
/** A stage's kind, or `earlier` for a stage only an earlier version of the form has. */
type Kind = StageKind | 'earlier'
const stages = computed<{ key: string; kind: Kind }[]>(() => {
  const known = listDefinition.value ? workflowOf(listDefinition.value).stages : []
  const keys = new Set(known.map((s) => s.key))
  const left = Object.keys(list.value?.stages ?? {})
    .filter((key) => !keys.has(key))
    .map((key) => ({ key, kind: 'earlier' as Kind }))
  return [...known.map((s) => ({ key: s.key, kind: s.kind })), ...left]
})
const kindOf = (key: string): Kind =>
  (listDefinition.value && stageOf(listDefinition.value, key)?.kind) || 'earlier'

// ---- the stage tiles over the table ----
const tiles = computed(() =>
  stages.value.map((s) => ({
    key: s.key,
    name: stageName(listDefinition.value, s.key),
    kind: s.kind,
    count: list.value?.stages[s.key] ?? 0,
    on: stageFilter.value === s.key,
  })),
)
const everyCount = computed(() =>
  Object.values(list.value?.stages ?? {}).reduce((sum, n) => sum + n, 0),
)
function pickStage(key: string) {
  setQuery({ stage: stageFilter.value === key ? null : key })
}

// ---- the board: every stage a column, the responses of this page as cards ----
const columns = computed<BoardColumn[]>(() =>
  stages.value.map((s) => ({
    key: s.key,
    name: stageName(listDefinition.value, s.key),
    count: list.value?.stages[s.key] ?? 0,
    cards: (list.value?.responses ?? []).filter((r) => r.stage === s.key),
  })),
)
// The moves the reader may make from a stage, on the newest version: decisions for those who
// decide, other moves for those who move. The server checks against the response's own version.
const allowedFrom = (def: Definition | undefined, stage: string) =>
  def
    ? movesFrom(def, stage, 'staff').filter((m) =>
        isDecision(def, m) ? can.value.decide : can.value.move,
      )
    : []
const targets = (from: string) => [
  ...new Set(allowedFrom(listDefinition.value, from).map((m) => m.to)),
]

// ---- the order the reader steps through with Newer and Older: by time, in either view ----
const ordered = computed<Summary[]>(() => list.value?.responses ?? [])

const open = ref<{
  response: Detail
  summary: Summary
  definition: Definition
  version: number | null
  retentionBase: RetentionBase | null
  review: RoundView | null
} | null>(null)
const readerOpen = computed({
  get: () => open.value !== null,
  set: (value: boolean) => {
    if (!value) close()
  },
})
const opening = ref<string | null>(null)
const said = ref<{ tone: 'success' | 'error'; text: string; stepUp?: boolean } | null>(null)

// A response's number is its place among those kept, so it changes as older ones are deleted;
// its link doesn't, and is what to pass on (Ezra, #403). The footer's status region says what
// happened.
async function copyLink(id: string) {
  const link = new URL(route.path, window.location.origin)
  link.searchParams.set('response', id)
  try {
    await navigator.clipboard.writeText(link.href)
    said.value = { tone: 'success', text: t('forms.responses.link_copied') }
  } catch {
    said.value = { tone: 'error', text: t('forms.responses.link_not_copied') }
  }
}
const busy = ref(false)
const reason = ref('')
const reasonError = ref('')
const reasonId = useId()
/** The move waiting for its reason: a decision, or a move that asks for one. */
const deciding = ref<Transition | null>(null)
const confirmDelete = ref(false)
const confirmHandOver = ref(false)
const heading = useTemplateRef<HTMLElement>('detailHeading')

const refusalText = (code: string) =>
  refusalMessage(code, { t, te }, ['forms.responses.refusals', BUILDER_REFUSALS])

function resetReader() {
  confirmDelete.value = false
  confirmHandOver.value = false
  deciding.value = null
  reason.value = ''
  reasonError.value = ''
}

// Each show() takes a ticket; closing the reader or a later show() makes an earlier answer stale,
// so a slow answer can't reopen a closed reader or replace a newer response (Theo, #403).
let ticket = 0
/** The response shown last, so focus can go back to its row or card when the reader closes. */
let lastShown: string | null = null
async function show(summary: Summary, { focus = true, keepSaid = false } = {}) {
  const mine = ++ticket
  opening.value = summary.id
  if (!keepSaid) said.value = null
  resetReader()
  try {
    const got = await withPasskeyCheck(() =>
      $fetch<{
        ok: true
        response: Detail
        version: {
          number: number | null
          definition: Definition
          retentionBase?: RetentionBase
        } | null
        review?: RoundView | null
      }>(`${base.value}/responses/${encodeURIComponent(summary.id)}`),
    )
    if (!got.version) throw new Error('no version')
    if (mine !== ticket) return
    lastShown = summary.id
    open.value = {
      response: got.response,
      summary,
      definition: got.version.definition,
      version: got.version.number,
      retentionBase: got.version.retentionBase ?? null,
      review: got.review ?? null,
    }
    if (asked.value !== summary.id) setQuery({ response: summary.id })
    if (focus) {
      await nextTick()
      heading.value?.focus()
    }
  } catch (failure) {
    if (mine === ticket)
      said.value = { tone: 'error', text: refusalText(refusalOf(failure) ?? 'failed') }
  } finally {
    if (mine === ticket) opening.value = null
  }
}
function close() {
  ticket++
  opening.value = null
  open.value = null
  resetReader()
  setQuery({ response: null })
}

// The review queue links here with `?response=<id>`: that response opens once the list is in.
watch(
  () => list.value?.responses,
  (responses) => {
    const summary = asked.value ? responses?.find((r) => r.id === asked.value) : undefined
    if (summary && open.value?.response.id !== summary.id && opening.value === null)
      void show(summary)
  },
  { immediate: true },
)

const place = computed(() =>
  open.value ? ordered.value.findIndex((r) => r.id === open.value!.response.id) : -1,
)
const step = (by: number) => {
  const next = ordered.value[place.value + by]
  if (next) void show(next)
}

const pages = computed(() =>
  open.value ? formsAnswerPages(open.value.definition, open.value.response.answers, t) : [],
)
const moves = computed<Transition[]>(() =>
  open.value ? allowedFrom(open.value.definition, open.value.response.stage) : [],
)
const canPass = computed(
  () => can.value.handOver && (open.value ? hasFreeText(open.value.definition) : false),
)
// Every decision needs a reason on the server, whatever its move says (Ezra, #182).
const asksReason = (m: Transition) =>
  !!open.value && (isDecision(open.value.definition, m) || m.needsReason === true)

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
const recordable = computed(() =>
  can.value.move &&
  (retentionBase.value === 'replied' ||
    (retentionBase.value === 'outcome_told' && decided.value && !told.value))
    ? (retentionBase.value as 'replied' | 'outcome_told')
    : null,
)
function record(name: 'replied' | 'outcome_told') {
  void act('event', { event: name }, t(`forms.responses.events.${name}_done`), false)
}
// When the reader closes, focus goes back to the row or card of the response shown last, or to
// the list's heading if that response has gone (Robin, #403).
function closedFocus(event: Event) {
  event.preventDefault()
  const back = lastShown
    ? document.querySelector<HTMLElement>(`[data-response="${CSS.escape(lastShown)}"]`)
    : null
  if (back) back.focus()
  else void focusFirst('responses-list')
}
// What a stage tile did, for screen readers: the table under it changes without a page load.
// Set once a list has loaded, so it never announces the count of the list it replaces (Robin, #403).
// Said once the list for a newly chosen stage has arrived, and not again after each move, which
// would only repeat it (Robin, #403).
const shownText = ref('')
let shownFor: string | null | undefined
watch(list, (got) => {
  if (!got || shownFor === stageFilter.value) return
  shownFor = stageFilter.value
  shownText.value = stageFilter.value
    ? t('forms.responses.table.shown_at', {
        stage: stageName(listDefinition.value, stageFilter.value),
        count: got.total,
      })
    : t('forms.responses.table.shown_every', { count: got.total })
})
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
  responseId = open.value?.response.id,
) {
  if (!responseId || busy.value) return
  busy.value = true
  said.value = null
  try {
    await withPasskeyCheck(() =>
      $fetch(`${base.value}/responses/${encodeURIComponent(responseId)}/${path}`, {
        method: 'POST',
        body,
      }),
    )
    await refresh()
    if (closes) {
      close()
      await focusFirst('responses-list')
    } else if (open.value?.response.id === responseId) {
      // Read it again even when it has left the stage the table shows, and put focus on its
      // heading, as the button pressed is drawn again (Robin, Theo, #403).
      const summary = list.value?.responses.find((r) => r.id === responseId) ?? open.value.summary
      await show(summary)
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
function send(transition: Transition, responseId?: string, def?: Definition) {
  const asks = asksReason(transition)
  void act(
    'move',
    { transition: transition.key, ...(asks ? { reason: reason.value.trim() } : {}) },
    t('forms.responses.moved', { stage: stageName(def ?? open.value?.definition, transition.to) }),
    false,
    responseId,
  )
}
async function move(transition: Transition) {
  if (asksReason(transition)) {
    deciding.value = transition
    reasonError.value = ''
    await focusFirst(reasonId)
    return
  }
  send(transition)
}
async function confirmMove() {
  if (!deciding.value) return
  if (reason.value.trim() === '') {
    reasonError.value = t('forms.responses.refusals.reason_needed')
    await focusFirst(reasonId)
    return
  }
  send(deciding.value)
}
async function stopDeciding() {
  const was = deciding.value
  deciding.value = null
  reason.value = ''
  reasonError.value = ''
  if (was) await focusFirst(`${uid}-move-${was.key}`)
}

// A card dropped on the board: a move that asks for a reason opens the response, waiting for it;
// any other move is made at once. The newest version's moves are offered; the server checks the
// response's own version and refuses a move that isn't open there.
async function dropped(responseId: string, stage: string) {
  const summary = list.value?.responses.find((r) => r.id === responseId)
  const def = listDefinition.value
  if (!summary || !def) return
  const transition = allowedFrom(def, summary.stage).find((m) => m.to === stage)
  if (!transition) return
  // Sent on the newest version and needing no reason: move it now.
  const sameVersion = summary.versionId === form.value?.live?.id
  if (sameVersion && !isDecision(def, transition) && !transition.needsReason) {
    send(transition, responseId, def)
    return
  }
  // Otherwise open it and use its own version's move to that stage, asking for a reason where
  // that move needs one, or say it can't go there (Theo, #403).
  await show(summary, { focus: false })
  if (open.value?.response.id !== responseId) return
  // On the same version, the move already chosen; on another, that version's move to the stage.
  const own = allowedFrom(open.value.definition, open.value.response.stage).find((m) =>
    sameVersion ? m.key === transition.key : m.to === stage,
  )
  if (own) await move(own)
  else {
    said.value = { tone: 'error', text: t('forms.responses.board.cannot') }
    heading.value?.focus()
  }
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
    const got = await withPasskeyCheck(() =>
      $fetch<FormsExport & { ok: true }>(`${base.value}/responses/export`),
    )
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
  const summary = open.value?.summary
  if (summary) await show(summary, { focus: false })
  said.value = { tone: 'success', text }
  // The panel is drawn again, so focus would be lost: put it on the panel's heading (Robin, #196).
  await focusFirst('response-review-heading')
}
async function conflicted(text: string) {
  close()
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
    <div class="forms-responses__head">
      <div>
        <h1>{{ formName }}</h1>
        <p class="forms-responses__lead">
          {{ t('forms.responses.lead_at', { slug: form?.form.slug ?? '' }) }}
        </p>
      </div>
      <div class="forms-responses__tools">
        <div role="group" :aria-label="t('forms.responses.views.label')" class="forms-views">
          <UButton
            v-for="v in ['table', 'board'] as const"
            :key="v"
            :variant="view === v ? 'outline' : 'ghost'"
            color="neutral"
            size="sm"
            class="forms-views__option"
            :class="{ 'forms-views__option--on': view === v }"
            :aria-pressed="view === v ? 'true' : 'false'"
            :icon="v === 'table' ? 'i-lucide-table-2' : 'i-lucide-columns-3'"
            :label="t(`forms.responses.views.${v}`)"
            @click="setQuery({ view: v === 'board' ? 'board' : null, stage: null })"
          />
        </div>
        <UButton
          v-if="can.export && everyCount > 0 && !confirmExport"
          :id="`${uid}-export`"
          variant="outline"
          :label="t('forms.responses.export.button')"
          @click="askExport"
        />
      </div>
    </div>

    <div
      v-if="confirmExport"
      role="group"
      class="forms-responses__check"
      :aria-labelledby="`${uid}-export-check`"
    >
      <p :id="`${uid}-export-check`" tabindex="-1">{{ t('forms.responses.export.check') }}</p>
      <div class="forms-publish__actions">
        <UButton :loading="exporting" :label="t('forms.responses.export.yes')" @click="exportAll" />
        <UButton variant="ghost" :label="t('forms.responses.cancel')" @click="cancelExport" />
      </div>
    </div>

    <div role="status" aria-live="polite" class="forms-responses__said">
      <UAlert v-if="said && !open" :color="said.tone" variant="subtle" :title="said.text">
        <template v-if="said.stepUp" #description>
          <AdminPasskeyCheckButton />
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
    <template v-else>
      <h2 id="responses-list" class="sr-only" tabindex="-1">{{ t('forms.responses.list') }}</h2>

      <template v-if="view === 'table'">
        <div
          v-if="tiles.length > 1"
          role="group"
          :aria-label="t('forms.responses.tiles.label')"
          class="forms-tiles"
        >
          <button
            v-for="tile in tiles"
            :key="tile.key"
            type="button"
            class="forms-tile"
            :class="[`forms-tile--${tile.kind}`, { 'forms-tile--on': tile.on }]"
            :aria-pressed="tile.on ? 'true' : 'false'"
            @click="pickStage(tile.key)"
          >
            <span class="forms-tile__name">
              <span class="forms-stage-dot" :class="`forms-stage-dot--${tile.kind}`" />
              {{ tile.name }}
            </span>
            <span class="forms-tile__count">
              <span aria-hidden="true">{{ tile.count }}</span>
              <span class="sr-only">{{ t('forms.responses.board.count', { n: tile.count }) }}</span>
            </span>
            <span v-if="te(`forms.responses.tiles.kinds.${tile.kind}`)" class="forms-tile__hint">
              {{ t(`forms.responses.tiles.kinds.${tile.kind}`) }}
            </span>
          </button>
        </div>

        <p class="sr-only" role="status">{{ shownText }}</p>
        <div v-if="(list?.responses.length ?? 0) > 0" class="admin-table-scroll">
          <table class="forms-table forms-responses__table">
            <caption>
              {{
                stageFilter
                  ? t('forms.responses.table.at_stage', {
                      stage: stageName(listDefinition, stageFilter),
                    })
                  : t('forms.responses.table.every')
              }}
              <UButton
                v-if="stageFilter"
                variant="link"
                size="sm"
                :label="t('forms.responses.table.show_every')"
                @click="setQuery({ stage: null })"
              />
            </caption>
            <thead>
              <tr>
                <th scope="col">{{ t('forms.responses.table.answer') }}</th>
                <th scope="col">{{ t('forms.responses.table.received') }}</th>
                <th scope="col">{{ t('forms.responses.stage') }}</th>
                <th scope="col">{{ t('forms.responses.table.deleted') }}</th>
                <th scope="col">
                  <span class="sr-only">{{ t('forms.responses.table.open') }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="summary in list?.responses ?? []"
                :key="summary.id"
                :class="{ 'forms-responses__row--open': open?.response.id === summary.id }"
              >
                <th scope="row" class="forms-responses__number">
                  {{ summary.number }}
                </th>
                <td class="forms-responses__when">{{ at(summary.receivedAt) }}</td>
                <td>
                  <span class="forms-stage" :class="`forms-stage--${kindOf(summary.stage)}`">
                    {{ stageName(listDefinition, summary.stage) }}
                  </span>
                </td>
                <td class="forms-responses__when">{{ day(summary.deleteAfter) }}</td>
                <td class="forms-responses__read">
                  <UButton
                    variant="link"
                    :loading="opening === summary.id"
                    :aria-current="open?.response.id === summary.id ? 'true' : undefined"
                    :label="t('forms.responses.read')"
                    :aria-label="t('forms.responses.read_label', { n: summary.number })"
                    :data-response="summary.id"
                    @click="show(summary)"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="(list?.responses.length ?? 0) === 0" class="forms-responses__empty">
          <p>{{ stageFilter ? t('forms.responses.none_at_stage') : t('forms.responses.none') }}</p>
          <UButton
            v-if="stageFilter"
            variant="link"
            :label="t('forms.responses.table.show_every')"
            @click="setQuery({ stage: null })"
          />
        </div>
      </template>

      <FormsResponsesBoard
        v-else
        :columns="columns"
        :targets="targets"
        :current="open?.response.id ?? null"
        :at="atShort"
        :day="day"
        @open="
          (rid: string) => {
            const s = list?.responses.find((r) => r.id === rid)
            if (s) show(s)
          }
        "
        @drop="dropped"
      />

      <nav
        v-if="list?.next || before"
        class="forms-publish__actions forms-responses__pages"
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
          size="sm"
          :label="t('forms.responses.pages.newer')"
          @click="newer"
        />
        <UButton
          v-if="list?.next"
          variant="outline"
          size="sm"
          :label="t('forms.responses.pages.older')"
          @click="older"
        />
      </nav>
    </template>

    <USlideover
      v-model:open="readerOpen"
      :content="{
        onOpenAutoFocus: (e: Event) => e.preventDefault(),
        onCloseAutoFocus: closedFocus,
      }"
      :title="open ? t('forms.responses.number_long', { n: open.summary.number }) : ''"
      :description="
        open
          ? open.version === null
            ? t('forms.responses.reader_facts_unversioned', {
                when: at(open.response.receivedAt),
                day: day(open.summary.deleteAfter),
              })
            : t('forms.responses.reader_facts', {
                when: at(open.response.receivedAt),
                version: open.version,
                day: day(open.summary.deleteAfter),
              })
          : ''
      "
      :ui="{
        content: 'max-w-2xl forms-reader',
        body: 'forms-reader__body',
        footer: 'forms-reader__foot',
      }"
    >
      <template #title>
        <span v-if="open" class="forms-reader__title">
          <span id="response-heading" ref="detailHeading" tabindex="-1">
            {{ t('forms.responses.number_long', { n: open.summary.number }) }}
          </span>
          <span class="forms-stage" :class="`forms-stage--${kindOf(open.response.stage)}`">
            {{ stageName(open.definition, open.response.stage) }}
          </span>
        </span>
      </template>
      <template #body>
        <div v-if="open" class="forms-responses__detail">
          <nav
            v-if="ordered.length > 1 && place >= 0"
            class="forms-reader__steps"
            :aria-label="t('forms.responses.steps.label')"
          >
            <span>{{
              t('forms.responses.steps.place', { n: place + 1, total: ordered.length })
            }}</span>
            <span class="forms-reader__step-buttons">
              <UButton
                variant="link"
                icon="i-lucide-chevron-left"
                :disabled="place <= 0"
                :label="t('forms.responses.steps.newer')"
                @click="step(-1)"
              />
              <UButton
                variant="link"
                trailing-icon="i-lucide-chevron-right"
                :disabled="place < 0 || place >= ordered.length - 1"
                :label="t('forms.responses.steps.older')"
                @click="step(1)"
              />
            </span>
          </nav>

          <p class="forms-reader__link">
            <UButton
              variant="link"
              icon="i-lucide-link"
              :label="t('forms.responses.copy_link')"
              @click="copyLink(open.summary.id)"
            />
          </p>

          <dl v-if="open.response.address" class="forms-responses__answers">
            <dt>{{ t('forms.responses.address') }}</dt>
            <dd>{{ visibleText(open.response.address) }}</dd>
          </dl>

          <p v-if="pages.length === 0">{{ t('forms.responses.no_answers') }}</p>
          <section v-for="page in pages" :key="page.id" class="forms-responses__page">
            <h3 v-if="open.definition.pages.length > 1">{{ page.title }}</h3>
            <dl class="forms-responses__answers">
              <template v-for="row in page.rows" :key="row.key">
                <dt>
                  <template v-if="row.entry">{{ row.entry.name }}: </template>{{ row.label }}
                </dt>
                <dd>{{ visibleText(row.text) }}</dd>
              </template>
            </dl>
          </section>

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
            <ol class="forms-reader__history">
              <li v-for="(m, n) in open.response.moves" :key="n">
                {{ historyText(m) }}
                <template v-if="m.reason">
                  {{ t('forms.responses.history_reason', { reason: visibleText(m.reason) }) }}
                </template>
              </li>
            </ol>
          </template>

          <template v-if="canPass || can.delete">
            <h3>{{ t('forms.responses.other_actions') }}</h3>
            <p class="forms-settings__note">{{ t('forms.responses.other_actions_help') }}</p>
            <div class="forms-publish__actions">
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
          </template>
        </div>
      </template>
      <template v-if="open" #footer>
        <div class="forms-reader__next">
          <div role="status" aria-live="polite">
            <UAlert v-if="said" :color="said.tone" variant="subtle" :title="said.text">
              <template v-if="said.stepUp" #description>
                <AdminPasskeyCheckButton />
              </template>
            </UAlert>
          </div>
          <template v-if="deciding">
            <UFormField
              :label="t('forms.responses.reason')"
              :help="t('forms.responses.reason_help')"
              :error="reasonError || undefined"
            >
              <UTextarea
                :id="reasonId"
                v-model="reason"
                autoresize
                :rows="2"
                class="w-full"
                @update:model-value="reasonError = ''"
              />
            </UFormField>
            <div class="forms-reader__buttons">
              <UButton variant="ghost" :label="t('forms.responses.cancel')" @click="stopDeciding" />
              <UButton
                :loading="busy"
                :label="t('forms.responses.confirm_move', { move: deciding.label })"
                @click="confirmMove"
              />
            </div>
          </template>
          <div v-else-if="moves.length || recordable" class="forms-reader__buttons">
            <span class="forms-reader__next-name">{{ t('forms.responses.next') }}</span>
            <UButton
              v-if="recordable"
              variant="outline"
              :disabled="busy"
              :label="t(`forms.responses.events.${recordable}`)"
              @click="record(recordable)"
            />
            <UButton
              v-for="(m, n) in moves"
              :id="`${uid}-move-${m.key}`"
              :key="m.key"
              :variant="n === moves.length - 1 ? 'solid' : 'outline'"
              :disabled="busy"
              :label="m.label"
              @click="move(m)"
            />
          </div>
          <p v-if="recordable && !deciding" class="forms-settings__note">
            {{ t(`forms.responses.events.${recordable}_help`) }}
          </p>
        </div>
      </template>
    </USlideover>
  </div>
</template>
