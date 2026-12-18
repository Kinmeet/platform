<script setup lang="ts">
// A form as a person fills it in, page by page, driven by the one engine (ADR-0011): what is
// shown, what is required, what is wrong, where Continue goes and where the form ends. In the
// builder it is the preview and keeps nothing; on a form's own page `send` stores the answers,
// and the form only says it has been sent once that has worked.
import {
  evaluate,
  issuesOnPage,
  nextStep,
  otherKey,
  respondentQuestion,
  reviewOf,
  type Answers,
  type Context,
  type Definition,
  type Ending,
  type Entry,
  type Group,
  type Item,
  type Question,
  type Respondent,
  type ReviewLine,
  type Value,
} from '#shared/forms/engine'
import { figureName, figureText } from '#shared/forms/figures'
import type { SummaryItem } from './FormsErrorSummary.vue'

const props = defineProps<{
  definition: Definition
  context: Context
  /**
   * Stores the answers. Resolves false when it could not, and the person stays where they are,
   * or with the server's issues, by answer path, when it found answers that need another look.
   */
  send?: (answers: Answers) => Promise<boolean | { issues: Record<string, unknown[]> }>
  /** The language the author's text is in, where it differs from the site's (WCAG 3.1.2). */
  textLang?: string
  /**
   * How the form is framed (#308). `plain` is the builder's preview. `page` is a form on its own
   * page, under the page's `h1` and introduction. `steps` is an application: each page's title is
   * the `h1`, beside a list of the steps and under `eyebrow` ("Applying for: Trustee").
   */
  variant?: 'plain' | 'page' | 'steps'
  eyebrow?: string
  /** The page's own heading once the answers are sent, in place of the general one (#323). */
  sentTitle?: string
  /**
   * Each step is an entry in the browser's history, so its Back button goes back a step and only
   * leaves the form from the first one (B28). A form on its own page only, never the preview.
   */
  history?: boolean
}>()
const emit = defineEmits<{
  ended: [ending: Ending | 'sent' | null]
  /** The server turned answers down, but none of them is on a page the form can show. */
  unplaced: []
}>()
const answers = defineModel<Answers>({ default: () => ({}) })
const { t, locale } = useI18n()

const evaluation = computed(() => evaluate(props.definition, answers.value, props.context))
const pageId = ref(props.definition.pages[0]!.id)
const sending = ref(false)
const checked = ref(false)
const ended = ref<Ending | 'sent' | null>(null)
watch(ended, (value) => emit('ended', value))
const variant = computed(() => props.variant ?? 'plain')
/** The form ends with a "check and send" step, where the person reads everything back (#310). */
const reviewOn = computed(() => props.definition.presentation?.review === true)
/** On that step: the questions are put away and the answers are read back. */
const reviewing = ref(false)
/**
 * Changing an answer from that step (B25): Continue goes straight back to it, past every page
 * already filled in, unless the change opened a page not answered yet.
 */
const changing = ref(false)
/** Sent, or ended on a page that keeps the answers: there is nothing to go back to. */
const stored = computed(() => ended.value === 'sent' || ended.value?.submits === true)
// An edit in the builder can remove the open page, or the route can stop passing through it.
watchEffect(() => {
  if (!evaluation.value.route.includes(pageId.value))
    pageId.value = evaluation.value.route[0] ?? props.definition.pages[0]!.id
})
const page = computed(() => props.definition.pages.find((p) => p.id === pageId.value)!)
const at = computed(() => evaluation.value.route.indexOf(pageId.value))
// The step list follows the answers as they stood when the person last moved page, never an
// answer still being chosen, so an answer that will end the form changes nothing until they
// continue (#316). Going Back keeps the answers they settled, so the list doesn't change either
// (Robin, #317).
const copy = (value: Answers): Answers => JSON.parse(JSON.stringify(value))
const settled = ref<Answers>(copy(answers.value))
const settle = () => (settled.value = copy(answers.value))
// Starting again sets the list itself: under v-model the cleared answers only come back from
// the parent after this page change, so copying them here would keep the old ones (Theo, #317).
let restarting = false
watch(pageId, () => {
  if (restarting) restarting = false
  else settle()
})
const settledEvaluation = computed(() => evaluate(props.definition, settled.value, props.context))
const stepRoute = computed(() => {
  const route = settledEvaluation.value.route
  // A builder edit can take the open page off the settled route; the live one always has it.
  return route.includes(pageId.value) ? route : evaluation.value.route
})
// The "check and send" step is on the list while the settled answers lead somewhere that sends; a
// route to an ending that keeps nothing skips it, as `nextStep` does.
const reviewStep = computed(
  () =>
    reviewOn.value &&
    (reviewing.value ||
      !settledEvaluation.value.ending ||
      settledEvaluation.value.ending.submits === true),
)
/** Where the person is on the step list, counted from 0: the extra last step while checking. */
const stepAt = computed(() =>
  reviewing.value ? stepRoute.value.length : stepRoute.value.indexOf(pageId.value),
)
const stepCount = computed(() => stepRoute.value.length + (reviewStep.value ? 1 : 0))
/** Pages the person has gone on from, so Back doesn't show them as not started again. */
const passed = ref(new Set<string>())
// A page that an earlier change has left with something to answer isn't done any more.
const stepsDone = computed(() =>
  stepRoute.value.flatMap((id, index) =>
    passed.value.has(id) &&
    !Object.keys(issuesOnPage(props.definition, evaluation.value, id)).length
      ? [index]
      : [],
  ),
)
type Shown = ShownIssue
// Answers the server turned down, though the page passed them (a date checked against today just
// after midnight, say). Shown against their questions in our own words until anything changes.
const refused = ref<Record<string, Shown[]>>({})
watch(answers, () => (refused.value = {}), { deep: true })
const issues = computed<Record<string, Shown[]>>(() =>
  checked.value
    ? {
        ...Object.fromEntries(
          Object.entries(refused.value).filter(([path]) => pageOf(path) === pageId.value),
        ),
        ...issuesOnPage(props.definition, evaluation.value, pageId.value),
      }
    : {},
)
/** The page an answer's path is asked on: a group's entries are asked on the group's page. */
const pageOf = (path: string) =>
  props.definition.pages.find((p) =>
    p.items.some(
      (item) =>
        item.id === path.split('.')[0] ||
        (item.kind === 'row' && item.items.some((q) => q.id === path)),
    ),
  )?.id
/**
 * Where Continue goes while changing an answer from "check and send" (B25): the first later page
 * on the route not filled in yet, or with something to answer, or else straight back to the check.
 * Nothing while not changing, or when the route now ends without sending, so Continue goes on as
 * usual.
 */
const changeTarget = computed<string | 'review' | null>(() => {
  if (!changing.value || reviewing.value) return null
  const route = evaluation.value.route
  const pending = route
    .slice(at.value + 1)
    .find(
      (id) =>
        !passed.value.has(id) ||
        Object.keys(issuesOnPage(props.definition, evaluation.value, id)).length > 0,
    )
  if (pending) return pending
  const ending = evaluation.value.ending
  return reviewOn.value && (!ending || ending.submits) ? 'review' : null
})
// The button says Send only where pressing it sends: an ending that keeps nothing is a Continue,
// and so is the last page of a form that is checked before it is sent.
const last = computed(() => {
  if (reviewing.value) return true
  const step = nextStep(evaluation.value, pageId.value, { review: reviewOn.value })
  return !('page' in step) && !('review' in step) && (!('ending' in step) || step.ending.submits)
})
// Each answer's words are worked out once per line, not once per place the template reads them.
const review = computed(() =>
  reviewing.value
    ? reviewOf(props.definition, evaluation.value).map((part) => ({
        ...part,
        lines: part.lines.map((line) => ({
          ...line,
          shown: answerWords(t, line.question, line.value, line.other),
        })),
      }))
    : [],
)
const top = useTemplateRef<HTMLElement>('top')
const heading = useTemplateRef<HTMLElement>('heading')
// The page's heading names the form, so it is a form landmark (Robin, #247).
const headingId = useId()

/**
 * Moves to another step. A move forward (`push`) is also an entry in the browser's history, so
 * the browser's Back button comes back to where the person was (B28).
 */
async function go(to: () => void, how: 'push' | 'none' = 'push') {
  to()
  checked.value = false
  if (how === 'push') record()
  await nextTick()
  top.value?.scrollIntoView({ block: 'start' })
  heading.value?.focus()
}

// The browser's history (B28). Every step moved to is a place, numbered by how deep in the
// form's history it is, and the address carries that number (`?step=2`), so the browser's own
// Back and Forward buttons move between steps. Step 0 is where the form started, with no number.
// A place that no longer means anything (the steps before "Send another", or any step once the
// answers are sent) is passed over in the direction the person was going, so Back from a sent
// form leaves the page as before.
interface Place {
  page: string
  reviewing: boolean
  changing: boolean
  ended: Ending | 'sent' | null
}
const router = useRouter()
const route = useRoute()
const places: (Place | undefined)[] = []
let depth = 0
const here = (): Place => ({
  page: pageId.value,
  reviewing: reviewing.value,
  changing: changing.value,
  ended: ended.value,
})
const stepQuery = (n: number) => {
  const { step: _, ...rest } = route.query
  return n ? { ...rest, step: String(n) } : rest
}
function record() {
  if (!props.history) return
  depth += 1
  places.length = depth
  places[depth] = here()
  router.push({ query: stepQuery(depth) })
}
onMounted(() => {
  if (!props.history) return
  places[0] = here()
  // A reloaded or shared address starts from the beginning: the answers were in the page only.
  if (route.query.step !== undefined) router.replace({ query: stepQuery(0) })
})
watch(
  () => route.query.step,
  (value) => {
    if (!props.history) return
    const n = Number(value ?? 0) || 0
    if (n === depth) return
    const from = depth
    depth = n
    const place = places[n]
    if (!place || stored.value) {
      if (n < from) router.back()
      else router.forward()
      return
    }
    go(() => {
      ended.value = place.ended
      reviewing.value = place.reviewing
      changing.value = place.changing
      pageId.value = place.page
    }, 'none')
  },
)
/** Sends, where this is a real form. False means it was not stored, so nothing may say it was. */
async function deliver(): Promise<boolean> {
  if (!props.send) return true
  sending.value = true
  let result: Awaited<ReturnType<NonNullable<typeof props.send>>>
  try {
    result = await props.send(evaluation.value.answers)
  } finally {
    sending.value = false
  }
  if (typeof result === 'boolean') return result
  const found = Object.keys(result.issues).filter((path) => pageOf(path) !== undefined)
  // Our own words for the rule the server named, where we have them (#331).
  refused.value = Object.fromEntries(
    found.map((path) => [
      path,
      [serverIssue(result.issues[path]?.[0], askedAt(path).question, props.context.today)],
    ]),
  )
  const first = found[0] ? pageOf(found[0]) : undefined
  // Nothing to show against a question, so the page says sending failed instead of nothing.
  if (!first) emit('unplaced')
  else {
    reviewing.value = false
    changing.value = false
    pageId.value = first
    checked.value = true
    record()
    await nextTick()
    summary.value?.focus()
  }
  return false
}
async function next() {
  if (sending.value) return
  if (reviewing.value) {
    if (await deliver()) go(() => (ended.value = 'sent'))
    return
  }
  if (Object.keys(issuesOnPage(props.definition, evaluation.value, pageId.value)).length) {
    checked.value = true
    await nextTick()
    summary.value?.focus()
    return
  }
  passed.value = new Set(passed.value).add(pageId.value)
  const back = changeTarget.value
  if (back === 'review')
    return go(() => {
      settle()
      changing.value = false
      reviewing.value = true
    })
  if (back) return go(() => (pageId.value = back))
  changing.value = false
  const step = nextStep(evaluation.value, pageId.value, { review: reviewOn.value })
  if ('page' in step) return go(() => (pageId.value = step.page))
  if ('review' in step)
    return go(() => {
      settle()
      reviewing.value = true
    })
  if ('ending' in step) {
    if (step.ending.submits && !(await deliver())) return
    return go(() => (ended.value = step.ending))
  }
  if (await deliver()) go(() => (ended.value = 'sent'))
}
const summary = useTemplateRef<{ focus: () => void }>('summary')

const items = computed(() => props.definition.pages.flatMap((p) => p.items))
/** The question an answer's path is for, with the entry it is in for a group's answers. */
const askedAt = (
  path: string,
): { entry?: number; label: string; ours?: boolean; question?: Question } => {
  const parts = path.split('.')
  const id = parts.at(-1)!
  const entry = parts.length === 3 ? Number(parts[1]) + 1 : undefined
  for (const item of items.value) {
    if (item.id === path && item.kind === 'group') return { label: item.label }
    if (item.id === path && item.kind === 'respondent') {
      const question = asked(item)
      return { label: question.label, ours: !item.label, question }
    }
    const found = (
      item.kind === 'question'
        ? [item]
        : item.kind === 'row' || item.kind === 'group'
          ? item.items
          : []
    ).find((q) => q.id === id)
    if (found) return { entry, label: found.label, question: found }
  }
  return { label: path, ours: true }
}
/** Where an answer's question sits on its page, so the summary lists problems in page order. */
const placeOf = (path: string): number[] => {
  const [first, entry, inner] = path.split('.')
  const index = page.value.items.findIndex(
    (item) => item.id === first || (item.kind === 'row' && item.items.some((q) => q.id === first)),
  )
  const item = page.value.items[index]
  const within =
    item?.kind === 'row'
      ? item.items.findIndex((q) => q.id === first)
      : item?.kind === 'group' && inner
        ? item.items.findIndex((q) => q.id === inner)
        : -1
  return [index, entry === undefined ? -1 : Number(entry), within]
}
const byPlace = (a: string, b: string) => {
  const [x, y] = [placeOf(a), placeOf(b)]
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}
const summaryItems = computed<SummaryItem[]>(() =>
  Object.keys(issues.value)
    .sort(byPlace)
    .map((path) => {
      const where = askedAt(path)
      const issue = issues.value[path]![0]!
      return {
        path,
        entry: where.entry,
        // "Question: what to do" reads badly after a question's own full stop or question mark.
        question: where.label.trim().replace(/[.?!:]+$/, ''),
        questionLang: where.ours ? undefined : props.textLang,
        message: issueMessage(t, issue, where.question?.type),
        messageLang: issueIsAuthors(issue, where.question?.type) ? props.textLang : undefined,
      }
    }),
)
/** Follows a summary link to the control itself, not the box around it (Robin, #181). */
function toAnswer(path: string) {
  const target = document.getElementById(`answer-${path}`)
  const control = target?.matches('input, textarea, select, button, [tabindex]')
    ? target
    : target?.querySelector<HTMLElement>(
        'input:not([type="hidden"]), textarea, select, button[role="radio"], button[role="combobox"], button, [tabindex]:not([tabindex="-1"])',
      )
  target?.scrollIntoView({ block: 'start' })
  ;(control ?? target)?.focus()
}
// Back from "check and send" is the last page, where the person was. On a form's own page it is
// the browser's Back, so the two never disagree about where back is (B28).
const back = () => {
  if (sending.value) return
  if (props.history && depth > 0) return router.back()
  go(() => {
    if (reviewing.value) reviewing.value = false
    else pageId.value = evaluation.value.route[at.value - 1]!
  }, 'none')
}
/** "Change" on the check step: back to that page, then straight back to the check (B25). */
const change = (target: string) =>
  !sending.value &&
  go(() => {
    reviewing.value = false
    changing.value = true
    pageId.value = target
  })
/** Starts again with nothing filled in, as "Send another message" does. */
function restart() {
  // The steps of the answers already sent are passed over by the browser's Back button.
  places.fill(undefined)
  forgetRemoved()
  return go(() => {
    answers.value = {}
    passed.value = new Set()
    ended.value = null
    reviewing.value = false
    changing.value = false
    const first = props.definition.pages[0]!.id
    restarting = pageId.value !== first
    pageId.value = first
    settled.value = {}
  })
}
/** Leaves an ending that kept nothing, back to the page it was reached from, answers kept. */
const leaveEnding = () =>
  props.history && depth > 0 ? router.back() : go(() => (ended.value = null), 'none')
/** Moves focus to the page's heading, as moving page does. */
const focusHeading = () => heading.value?.focus()
defineExpose({ restart, focusHeading })

const set = (id: string, value: Value | Entry[]) => {
  answers.value = { ...answers.value, [id]: value }
}
/**
 * The entry last removed, so it can be put back where it was (B29). It stays offered, with no
 * time limit, until the person adds or removes another entry or moves to another step.
 */
const removed = ref<{ group: string; index: number; entry: Entry } | null>(null)
/** The entry Undo last put back, so the status region can say so. */
const restored = ref<{ group: string; index: number } | null>(null)
/** Drops the Undo offer and its notice. */
function forgetRemoved() {
  removed.value = null
  restored.value = null
}
watch([pageId, reviewing], forgetRemoved)
// Once the answers are stored they are gone from here, and so is anything taken out of them:
// "Send another" must never offer to put back the last person's entry.
watch(stored, (now) => now && forgetRemoved())
/** Adds an entry and takes focus to its first field. */
async function addEntry(g: Group) {
  forgetRemoved()
  const n = entries(g).length
  set(g.id, [...entries(g), {}])
  await nextTick()
  document
    .getElementById(`entry-${g.id}-${n}`)
    ?.querySelector<HTMLElement>(
      'input:not([type="hidden"]), textarea, select, button[role="radio"], button[role="combobox"], button[role="checkbox"]',
    )
    ?.focus()
}
/** Removes an entry; focus moves to the entry now in its place, or to "Add another". */
async function removeEntry(g: Group, i: number) {
  restored.value = null
  removed.value = { group: g.id, index: i, entry: entries(g)[i]! }
  set(
    g.id,
    entries(g).filter((_, j) => j !== i),
  )
  await nextTick()
  ;(
    document.getElementById(`entry-${g.id}-${i}`) ??
    document.getElementById(`add-${g.id}`) ??
    document.getElementById(`answer-${g.id}`)
  )?.focus()
}
/** Puts the removed entry back in its place, and takes focus to it. */
async function undoRemove(g: Group) {
  const undo = removed.value
  if (!undo || undo.group !== g.id) return
  removed.value = null
  restored.value = { group: g.id, index: undo.index }
  const next = [...entries(g)]
  next.splice(Math.min(undo.index, next.length), 0, undo.entry)
  set(g.id, next)
  await nextTick()
  document.getElementById(`entry-${g.id}-${undo.index}`)?.focus()
}
const entries = (g: Group) =>
  (Array.isArray(answers.value[g.id]) ? answers.value[g.id] : []) as Entry[]
const setEntry = (g: Group, i: number, key: string, value: Value) =>
  set(
    g.id,
    entries(g).map((e, j) => (j === i ? { ...e, [key]: value } : e)),
  )
const otherOf = (from: Record<string, unknown>, id: string) => {
  const text = from[otherKey(id)]
  return typeof text === 'string' ? text : undefined
}
const visible = (path: string) => evaluation.value.visible[path] !== false
// A calculation is shown on its own page only, after the questions, worked out as the answers change.
const calculated = computed(() =>
  (props.definition.calculations ?? [])
    .filter((c) => c.page === pageId.value)
    .map((c) => ({
      id: c.id,
      name: figureName(c),
      text: figureText(c.type, evaluation.value.calculated[c.id], locale.value),
    })),
)
const questionsOf = (item: Item): Question[] =>
  item.kind === 'question' ? [item] : item.kind === 'row' ? item.items : []
// The respondent item is answered as an email question, in our words where the author left theirs out.
const asked = (item: Respondent): Question =>
  respondentQuestion(item, { label: t('forms.fill.email'), help: t('forms.fill.email_help') })
const issueText = (path: string) => {
  const issue = issues.value[path]?.[0]
  return issue ? issueMessage(t, issue) : ''
}
// The step list's names for the pages on the person's route.
const titleOf = (id: string) => {
  const p = props.definition.pages.find((each) => each.id === id)!
  return p.title || t('forms.fill.page_n', { n: props.definition.pages.indexOf(p) + 1 })
}
const stepTitles = computed(() => [
  ...stepRoute.value.map(titleOf),
  ...(reviewStep.value ? [t('forms.fill.review.title')] : []),
])
/** The step list's titles are the author's, but for our own "Check and send". */
const ourStep = computed(() => (reviewStep.value ? stepRoute.value.length : -1))
/**
 * A question's name on the check step: its short heading where it has one ("Trustee rules"),
 * otherwise its label. TODO(#312): read `heading` directly once #312 adds it to Question.
 */
const lineName = (line: ReviewLine) =>
  (line.question as Question & { heading?: string }).heading?.trim() || line.question.label.trim()
const headingClass = computed(
  () =>
    ({
      plain: 'text-xl font-semibold',
      page: 'forms-fill__heading',
      steps: 'forms-fill__title',
    })[variant.value],
)
</script>

<template>
  <div
    ref="top"
    class="forms-fill scroll-mt-24"
    :class="[
      `forms-fill--${variant}`,
      variant === 'steps' && !stored ? 'forms-fill--with-side' : '',
      variant === 'plain' ? 'space-y-6' : '',
    ]"
  >
    <!-- An application's side column: what it is for and, while it is being filled in, where
         the person is. An ending that kept nothing keeps the name only (Robin, #82). -->
    <div v-if="variant === 'steps' && !stored" class="forms-fill__side">
      <p v-if="eyebrow" class="forms-eyebrow">{{ eyebrow }}</p>
      <FormsSteps
        v-if="!ended && stepCount > 1"
        :titles="stepTitles"
        :at="stepAt"
        :done="stepsDone"
        :text-lang="textLang"
        :ours="ourStep"
      />
    </div>
    <!-- Its heading takes focus, which reads it, so it isn't a live region as well (it would be
         read twice). -->
    <div v-if="ended" key="ended" class="forms-fill__main forms-ended">
      <p v-if="stored && variant !== 'plain'" class="sticker">{{ t('forms.fill.sent_label') }}</p>
      <component
        :is="variant === 'steps' ? 'h1' : 'h2'"
        ref="heading"
        tabindex="-1"
        :class="headingClass"
        :lang="ended === 'sent' ? undefined : textLang"
      >
        {{ ended === 'sent' ? (sentTitle ?? t('forms.fill.sent')) : ended.title }}
      </component>
      <FormsText
        :lang="textLang"
        :text="ended === 'sent' ? definition.presentation?.confirmation : ended.message"
      />
      <slot name="ended" :ending="ended" :stored="stored" :restart="restart" />
      <!-- An ending that kept nothing may have come from a slip, so the answers are still here
           to change (#16). -->
      <UButton
        v-if="!stored"
        type="button"
        class="self-start"
        :label="t('forms.fill.back')"
        variant="ghost"
        @click="leaveEnding"
      />
    </div>
    <!-- A real form, so Enter in a field goes on and the page is a form to assistive technology.
         Our own checks and messages, not the browser's (APP-07, #211). -->
    <form
      v-else
      key="asking"
      class="forms-fill__main forms-fill__form"
      :class="variant === 'plain' ? 'space-y-6' : ''"
      novalidate
      :aria-labelledby="headingId"
      @submit.prevent="next"
    >
      <!-- An application lists its problems above the step's heading, as before (#308). -->
      <FormsErrorSummary
        v-if="variant === 'steps' && !reviewing && checked && summaryItems.length"
        ref="summary"
        :items="summaryItems"
        @go="toAnswer"
      />
      <FormsText
        v-if="
          variant === 'plain' && !reviewing && at === 0 && definition.presentation?.introduction
        "
        :lang="textLang"
        :text="definition.presentation.introduction"
      />
      <div class="forms-fill__heading-block">
        <p v-if="variant !== 'steps' && stepCount > 1" class="forms-fill__step">
          {{ t('forms.fill.step', { n: stepAt + 1, count: stepCount }) }}
        </p>
        <component
          :is="variant === 'steps' ? 'h1' : 'h2'"
          :id="headingId"
          ref="heading"
          tabindex="-1"
          :class="headingClass"
          :lang="!reviewing && page.title ? textLang : undefined"
        >
          {{
            reviewing
              ? t('forms.fill.review.title')
              : page.title || t('forms.fill.page_n', { n: definition.pages.indexOf(page) + 1 })
          }}
        </component>
        <FormsText
          v-if="
            variant === 'steps' && !reviewing && at === 0 && definition.presentation?.introduction
          "
          :lang="textLang"
          :text="definition.presentation.introduction"
        />
        <p v-if="!reviewing && page.help" class="forms-fill__help" :lang="textLang">
          {{ page.help }}
        </p>
      </div>
      <FormsErrorSummary
        v-if="variant !== 'steps' && !reviewing && checked && summaryItems.length"
        ref="summary"
        :items="summaryItems"
        @go="toAnswer"
      />
      <!-- "Check and send" (#310): each page on the route with its answers, as the application
           showed them before the engine. Every answer is text, never markup. -->
      <template v-if="reviewing">
        <section
          v-for="(part, index) in review"
          :key="part.page"
          class="patch patch--flat forms-check"
          :aria-labelledby="`${headingId}-check-${index}`"
        >
          <div class="forms-check__head">
            <h2 :id="`${headingId}-check-${index}`" :lang="part.title ? textLang : undefined">
              {{ titleOf(part.page) }}
            </h2>
            <button
              type="button"
              class="forms-check__change"
              :disabled="sending"
              @click="change(part.page)"
            >
              <span aria-hidden="true">{{ t('forms.fill.review.change') }}</span>
              <span class="sr-only">
                <i18n-t keypath="forms.fill.review.change_label" scope="global">
                  <template #section>
                    <span :lang="part.title ? textLang : undefined">{{ titleOf(part.page) }}</span>
                  </template>
                </i18n-t>
              </span>
            </button>
          </div>
          <dl v-if="part.lines.length" class="forms-answers">
            <template v-for="line in part.lines" :key="line.path">
              <dt>
                <i18n-t
                  v-if="line.path.split('.').length === 3"
                  keypath="forms.fill.review.in_entry"
                  scope="global"
                >
                  <template #n>{{ Number(line.path.split('.')[1]) + 1 }}</template>
                  <template #question>
                    <span :lang="textLang">{{ lineName(line) }}</span>
                  </template>
                </i18n-t>
                <span v-else :lang="lineName(line) ? textLang : undefined">
                  {{ lineName(line) || t('forms.fill.untitled') }}
                </span>
              </dt>
              <dd :lang="line.shown.authors ? textLang : undefined">
                {{ line.shown.text }}
              </dd>
            </template>
          </dl>
        </section>
        <slot name="review-note" />
      </template>
      <template v-for="item in reviewing ? [] : page.items" :key="item.id">
        <div v-if="item.kind === 'content' && visible(item.id)" class="note">
          <FormsText :lang="textLang" :text="item.text" />
        </div>
        <div
          v-else-if="item.kind === 'question' || item.kind === 'row'"
          :class="item.kind === 'row' ? 'grid gap-6 sm:grid-cols-2' : ''"
        >
          <template v-for="q in questionsOf(item)" :key="q.id">
            <FormsFillQuestion
              v-if="visible(q.id)"
              :id="`answer-${q.id}`"
              class="scroll-mt-4"
              :question="q"
              :required="evaluation.required[q.id] === true"
              :issues="issues[q.id]"
              :model-value="answers[q.id] as Value"
              :other="otherOf(answers, q.id)"
              :text-lang="textLang"
              @update:model-value="set(q.id, $event)"
              @update:other="set(otherKey(q.id), $event || undefined)"
            />
          </template>
        </div>
        <FormsFillQuestion
          v-else-if="item.kind === 'respondent' && visible(item.id)"
          :id="`answer-${item.id}`"
          class="scroll-mt-4"
          :question="asked(item)"
          :text-lang="item.label ? textLang : undefined"
          required
          :issues="issues[item.id]"
          :model-value="answers[item.id] as Value"
          @update:model-value="set(item.id, $event)"
        />
        <fieldset
          v-else-if="item.kind === 'group' && visible(item.id)"
          :id="`answer-${item.id}`"
          tabindex="-1"
          class="scroll-mt-4 space-y-3"
          :aria-describedby="
            [issues[item.id] ? `error-${item.id}` : '', item.help ? `help-${item.id}` : '']
              .filter(Boolean)
              .join(' ') || undefined
          "
        >
          <legend class="forms-question__legend" :lang="textLang">{{ item.label }}</legend>
          <p v-if="item.help" :id="`help-${item.id}`" class="forms-question__hint" :lang="textLang">
            {{ item.help }}
          </p>
          <p
            v-if="issues[item.id]"
            :id="`error-${item.id}`"
            class="forms-question__error"
            :lang="issues[item.id]?.[0]?.message ? textLang : undefined"
          >
            {{ issueText(item.id) }}
          </p>
          <fieldset
            v-for="(entry, i) in entries(item)"
            :id="`entry-${item.id}-${i}`"
            :key="i"
            tabindex="-1"
            class="relative space-y-4 rounded-lg border border-default p-4"
          >
            <!-- The legend is the fieldset's first child, so it names the entry (Robin, #181). -->
            <legend class="float-start pe-12 text-sm font-medium text-muted">
              {{ t('forms.fill.entry', { n: i + 1 }) }}
            </legend>
            <UButton
              type="button"
              class="absolute end-3 top-3"
              icon="i-lucide-trash-2"
              size="sm"
              color="neutral"
              variant="ghost"
              :aria-label="t('forms.fill.remove_entry', { n: i + 1 })"
              @click="removeEntry(item, i)"
            />
            <div class="clear-both" />
            <template v-for="q in item.items" :key="q.id">
              <FormsFillQuestion
                v-if="visible(`${item.id}.${i}.${q.id}`)"
                :id="`answer-${item.id}.${i}.${q.id}`"
                class="scroll-mt-4"
                :question="q"
                :required="evaluation.required[`${item.id}.${i}.${q.id}`] === true"
                :issues="issues[`${item.id}.${i}.${q.id}`]"
                :model-value="entry[q.id]"
                :other="otherOf(entry, q.id)"
                :text-lang="textLang"
                @update:model-value="setEntry(item, i, q.id, $event)"
                @update:other="setEntry(item, i, otherKey(q.id), $event || undefined)"
              />
            </template>
          </fieldset>
          <!-- Said politely when an entry goes, with Undo beside it until the next change (B29). The
               region is always there, so what it says is announced. -->
          <div class="forms-fill__removed">
            <p role="status" class="forms-fill__removed-text">
              {{
                removed?.group === item.id
                  ? t('forms.fill.entry_removed', { n: removed.index + 1 })
                  : restored?.group === item.id
                    ? t('forms.fill.entry_restored', { n: restored.index + 1 })
                    : ''
              }}
            </p>
            <UButton
              v-if="removed?.group === item.id"
              type="button"
              size="sm"
              color="neutral"
              variant="outline"
              icon="i-lucide-undo-2"
              :label="t('forms.fill.undo')"
              :aria-label="t('forms.fill.undo_remove', { n: removed.index + 1 })"
              @click="undoRemove(item)"
            />
          </div>
          <p
            v-if="item.max !== undefined && entries(item).length >= item.max"
            class="forms-question__hint"
          >
            {{ t('forms.fill.entries_full', { max: item.max }) }}
          </p>
          <UButton
            v-else
            :id="`add-${item.id}`"
            type="button"
            :label="t('forms.fill.add_entry')"
            icon="i-lucide-plus"
            color="neutral"
            variant="subtle"
            @click="addEntry(item)"
          />
        </fieldset>
      </template>
      <dl
        v-if="!reviewing && calculated.length"
        class="divide-y divide-default rounded-lg bg-elevated/50 px-3 text-sm"
      >
        <div v-for="c in calculated" :key="c.id" class="flex justify-between gap-4 py-2">
          <dt class="text-muted" :lang="textLang">{{ c.name }}</dt>
          <dd class="font-medium tabular-nums">{{ c.text || '–' }}</dd>
        </div>
      </dl>
      <!-- With a check step, sending is only from there, so the spam check and any send problem
           are shown there too (#310). -->
      <slot v-if="!reviewOn || reviewing" name="before-send" :last="last" />
      <!-- Continue first, then Back beside it as a link-like button, as the site's forms were. -->
      <div class="forms-fill__actions">
        <UButton
          :label="
            sending
              ? t('forms.fill.sending')
              : last
                ? (definition.presentation?.submitLabel ?? t('forms.fill.send'))
                : changeTarget === 'review'
                  ? t('forms.fill.review.save_and_check')
                  : t('forms.fill.continue')
          "
          :lang="!sending && last && definition.presentation?.submitLabel ? textLang : undefined"
          size="lg"
          class="justify-center"
          type="submit"
          :loading="sending"
        />
        <UButton
          v-if="at > 0 || reviewing"
          type="button"
          class="justify-center"
          :label="t('forms.fill.back')"
          variant="ghost"
          :disabled="sending"
          @click="back"
        />
      </div>
      <slot v-if="!reviewOn || reviewing" name="after-send" :last="last" />
    </form>
  </div>
</template>
