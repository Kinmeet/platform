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
  type Answers,
  type Context,
  type Definition,
  type Ending,
  type Entry,
  type Group,
  type Issue,
  type Item,
  type Question,
  type Respondent,
  type Value,
} from '#shared/forms/engine'
import { figureName, figureText } from '#shared/forms/figures'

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
}>()
const answers = defineModel<Answers>({ default: () => ({}) })
const { t, locale } = useI18n()

const evaluation = computed(() => evaluate(props.definition, answers.value, props.context))
const pageId = ref(props.definition.pages[0]!.id)
const sending = ref(false)
const checked = ref(false)
const ended = ref<Ending | 'sent' | null>(null)
// An edit in the builder can remove the open page, or the route can stop passing through it.
watchEffect(() => {
  if (!evaluation.value.route.includes(pageId.value))
    pageId.value = evaluation.value.route[0] ?? props.definition.pages[0]!.id
})
const page = computed(() => props.definition.pages.find((p) => p.id === pageId.value)!)
const at = computed(() => evaluation.value.route.indexOf(pageId.value))
/** An issue as shown: the engine's, or `server` for one only the server found. */
type Shown = Omit<Issue, 'rule'> & { rule: Issue['rule'] | 'server' }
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
// The button says Send only where pressing it sends: an ending that keeps nothing is a Continue.
const last = computed(() => {
  const step = nextStep(evaluation.value, pageId.value)
  return !('page' in step) && (!('ending' in step) || step.ending.submits)
})
const top = useTemplateRef<HTMLElement>('top')
const heading = useTemplateRef<HTMLElement>('heading')
// The page's heading names the form, so it is a form landmark (Robin, #247).
const headingId = useId()

async function go(to: () => void) {
  to()
  checked.value = false
  await nextTick()
  top.value?.scrollIntoView({ block: 'start' })
  heading.value?.focus()
}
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
  refused.value = Object.fromEntries(found.map((path) => [path, [{ rule: 'server' }]]))
  const first = found[0] ? pageOf(found[0]) : undefined
  if (first) {
    pageId.value = first
    checked.value = true
    await nextTick()
    summary.value?.focus()
  }
  return false
}
async function next() {
  if (sending.value) return
  if (Object.keys(issuesOnPage(props.definition, evaluation.value, pageId.value)).length) {
    checked.value = true
    await nextTick()
    summary.value?.focus()
    return
  }
  const step = nextStep(evaluation.value, pageId.value)
  if ('page' in step) return go(() => (pageId.value = step.page))
  if ('ending' in step) {
    if (step.ending.submits && !(await deliver())) return
    return go(() => (ended.value = step.ending))
  }
  if (await deliver()) go(() => (ended.value = 'sent'))
}
const summary = useTemplateRef<HTMLElement>('summary')

const items = computed(() => props.definition.pages.flatMap((p) => p.items))
/** The question's name for the error summary, with the entry it is in for a group's answers. */
const labelOf = (path: string): { entry?: number; label: string; ours?: boolean } => {
  const parts = path.split('.')
  const id = parts.at(-1)!
  const entry = parts.length === 3 ? Number(parts[1]) + 1 : undefined
  for (const item of items.value) {
    if (item.id === path && item.kind === 'group') return { label: item.label }
    if (item.id === path && item.kind === 'respondent')
      return { label: asked(item).label, ours: !item.label }
    const found = (
      item.kind === 'question'
        ? [item]
        : item.kind === 'row' || item.kind === 'group'
          ? item.items
          : []
    ).find((q) => q.id === id)
    if (found) return { entry, label: found.label }
  }
  return { label: path, ours: true }
}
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
const back = () => go(() => (pageId.value = evaluation.value.route[at.value - 1]!))
function restart() {
  answers.value = {}
  ended.value = null
  pageId.value = props.definition.pages[0]!.id
  checked.value = false
}
defineExpose({ restart })

const set = (id: string, value: Value | Entry[]) => {
  answers.value = { ...answers.value, [id]: value }
}
/** Adds an entry and takes focus to its first field. */
async function addEntry(g: Group) {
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
  return issue ? issue.message || t(`forms.issues.${issue.rule}`, issue.params ?? {}) : ''
}
</script>

<template>
  <div ref="top" class="forms-fill scroll-mt-24 space-y-6">
    <div v-if="ended" key="ended" class="space-y-3" role="status">
      <h2
        ref="heading"
        tabindex="-1"
        class="text-xl font-semibold"
        :lang="ended === 'sent' ? undefined : textLang"
      >
        {{ ended === 'sent' ? t('forms.fill.sent') : ended.title }}
      </h2>
      <FormsText
        :lang="textLang"
        :text="ended === 'sent' ? definition.presentation?.confirmation : ended.message"
      />
      <slot name="ended" :ending="ended" />
    </div>
    <!-- A real form, so Enter in a field goes on and the page is a form to assistive technology.
         Our own checks and messages, not the browser's (APP-07, #211). -->
    <form
      v-else
      key="asking"
      class="space-y-6"
      novalidate
      :aria-labelledby="headingId"
      @submit.prevent="next"
    >
      <FormsText
        v-if="at === 0 && definition.presentation?.introduction"
        :lang="textLang"
        :text="definition.presentation.introduction"
      />
      <div>
        <p v-if="evaluation.route.length > 1" class="text-sm text-muted">
          {{ t('forms.fill.step', { n: at + 1, count: evaluation.route.length }) }}
        </p>
        <h2
          :id="headingId"
          ref="heading"
          tabindex="-1"
          class="text-xl font-semibold"
          :lang="page.title ? textLang : undefined"
        >
          {{ page.title || t('forms.fill.page_n', { n: definition.pages.indexOf(page) + 1 }) }}
        </h2>
        <p v-if="page.help" class="text-muted" :lang="textLang">{{ page.help }}</p>
      </div>
      <!-- Focused, so not also an alert, which many screen readers would read twice (APP-14). -->
      <div
        v-if="checked && Object.keys(issues).length"
        ref="summary"
        tabindex="-1"
        data-testid="error-summary"
        class="rounded-md border-2 border-error p-4"
      >
        <p class="font-semibold">
          {{
            t('forms.fill.fix', { count: Object.keys(issues).length }, Object.keys(issues).length)
          }}
        </p>
        <ul class="mt-2 list-disc ps-5">
          <li v-for="path in Object.keys(issues)" :key="path">
            <a :href="`#answer-${path}`" class="underline" @click.prevent="toAnswer(path)">
              <template v-if="labelOf(path).entry">
                {{ t('forms.fill.entry', { n: labelOf(path).entry }) }}:
              </template>
              <span :lang="labelOf(path).ours ? undefined : textLang">{{
                labelOf(path).label
              }}</span>
            </a>
          </li>
        </ul>
      </div>
      <template v-for="item in page.items" :key="item.id">
        <FormsText
          v-if="item.kind === 'content' && visible(item.id)"
          :lang="textLang"
          :text="item.text"
        />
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
            [item.help ? `help-${item.id}` : '', issues[item.id] ? `error-${item.id}` : '']
              .filter(Boolean)
              .join(' ') || undefined
          "
        >
          <legend class="font-medium" :lang="textLang">{{ item.label }}</legend>
          <p v-if="item.help" :id="`help-${item.id}`" class="text-sm text-muted" :lang="textLang">
            {{ item.help }}
          </p>
          <p
            v-if="issues[item.id]"
            :id="`error-${item.id}`"
            class="text-sm text-error"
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
          <UButton
            v-if="item.max === undefined || entries(item).length < item.max"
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
        v-if="calculated.length"
        class="divide-y divide-default rounded-lg bg-elevated/50 px-3 text-sm"
        aria-live="polite"
      >
        <div v-for="c in calculated" :key="c.id" class="flex justify-between gap-4 py-2">
          <dt class="text-muted" :lang="textLang">{{ c.name }}</dt>
          <dd class="font-medium tabular-nums">{{ c.text || '–' }}</dd>
        </div>
      </dl>
      <slot name="before-send" :last="last" />
      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <UButton
          v-if="at > 0"
          type="button"
          class="justify-center"
          :label="t('forms.fill.back')"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          @click="back"
        />
        <span v-else />
        <UButton
          :label="
            last
              ? (definition.presentation?.submitLabel ?? t('forms.fill.send'))
              : t('forms.fill.continue')
          "
          :lang="last && definition.presentation?.submitLabel ? textLang : undefined"
          :trailing-icon="last ? undefined : 'i-lucide-arrow-right'"
          size="lg"
          class="justify-center"
          type="submit"
          :loading="sending"
        />
      </div>
      <slot name="after-send" :last="last" />
    </form>
  </div>
</template>
