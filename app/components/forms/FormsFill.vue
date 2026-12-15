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
  type Item,
  type Question,
  type Respondent,
  type Value,
} from '#shared/forms/engine'
import { figureName, figureText } from '#shared/forms/figures'

const props = defineProps<{
  definition: Definition
  context: Context
  /** Stores the answers. Resolves false when it could not, and the person stays where they are. */
  send?: (answers: Answers) => Promise<boolean>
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
const issues = computed(() =>
  checked.value ? issuesOnPage(props.definition, evaluation.value, pageId.value) : {},
)
// The button says Send only where pressing it sends: an ending that keeps nothing is a Continue.
const last = computed(() => {
  const step = nextStep(evaluation.value, pageId.value)
  return !('page' in step) && (!('ending' in step) || step.ending.submits)
})
const top = useTemplateRef<HTMLElement>('top')
const heading = useTemplateRef<HTMLElement>('heading')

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
  try {
    return await props.send(evaluation.value.answers)
  } finally {
    sending.value = false
  }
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
const labelOf = (path: string): string => {
  const id = path.split('.').pop()!
  for (const item of items.value) {
    if (item.id === path && item.kind === 'group') return item.label
    if (item.id === path && item.kind === 'respondent') return asked(item).label
    const found = (
      item.kind === 'question'
        ? [item]
        : item.kind === 'row' || item.kind === 'group'
          ? item.items
          : []
    ).find((q) => q.id === id)
    if (found) return found.label
  }
  return path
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
      <h2 ref="heading" tabindex="-1" class="text-xl font-semibold">
        {{ ended === 'sent' ? t('forms.fill.sent') : ended.title }}
      </h2>
      <FormsText :text="ended === 'sent' ? definition.presentation?.confirmation : ended.message" />
      <slot name="ended" :ending="ended" />
    </div>
    <div v-else key="asking" class="space-y-6">
      <FormsText
        v-if="at === 0 && definition.presentation?.introduction"
        :text="definition.presentation.introduction"
      />
      <div>
        <p v-if="evaluation.route.length > 1" class="text-sm text-muted">
          {{ t('forms.fill.step', { n: at + 1, count: evaluation.route.length }) }}
        </p>
        <h2 ref="heading" tabindex="-1" class="text-xl font-semibold">
          {{ page.title || t('forms.fill.page_n', { n: definition.pages.indexOf(page) + 1 }) }}
        </h2>
        <p v-if="page.help" class="text-muted">{{ page.help }}</p>
      </div>
      <div
        v-if="checked && Object.keys(issues).length"
        ref="summary"
        tabindex="-1"
        role="alert"
        class="rounded-md border-2 border-error p-4"
      >
        <p class="font-semibold">
          {{
            t('forms.fill.fix', { count: Object.keys(issues).length }, Object.keys(issues).length)
          }}
        </p>
        <ul class="mt-2 list-disc ps-5">
          <li v-for="path in Object.keys(issues)" :key="path">
            <a :href="`#answer-${path}`" class="underline">{{ labelOf(path) }}</a>
          </li>
        </ul>
      </div>
      <template v-for="item in page.items" :key="item.id">
        <FormsText v-if="item.kind === 'content' && visible(item.id)" :text="item.text" />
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
          required
          :issues="issues[item.id]"
          :model-value="answers[item.id] as Value"
          @update:model-value="set(item.id, $event)"
        />
        <fieldset
          v-else-if="item.kind === 'group' && visible(item.id)"
          :id="`answer-${item.id}`"
          class="scroll-mt-4 space-y-3"
        >
          <legend class="font-medium">{{ item.label }}</legend>
          <p v-if="item.help" class="text-sm text-muted">{{ item.help }}</p>
          <p v-if="issues[item.id]" class="text-sm text-error">{{ issueText(item.id) }}</p>
          <div
            v-for="(entry, i) in entries(item)"
            :key="i"
            class="space-y-4 rounded-lg border border-default p-4"
          >
            <div class="flex items-center justify-between">
              <p class="text-sm font-medium text-muted">
                {{ t('forms.fill.entry', { n: i + 1 }) }}
              </p>
              <UButton
                icon="i-lucide-trash-2"
                size="sm"
                color="neutral"
                variant="ghost"
                :aria-label="t('forms.fill.remove_entry', { n: i + 1 })"
                @click="
                  set(
                    item.id,
                    entries(item).filter((_, j) => j !== i),
                  )
                "
              />
            </div>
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
                @update:model-value="setEntry(item, i, q.id, $event)"
                @update:other="setEntry(item, i, otherKey(q.id), $event || undefined)"
              />
            </template>
          </div>
          <UButton
            v-if="item.max === undefined || entries(item).length < item.max"
            :label="t('forms.fill.add_entry')"
            icon="i-lucide-plus"
            color="neutral"
            variant="subtle"
            @click="set(item.id, [...entries(item), {}])"
          />
        </fieldset>
      </template>
      <dl
        v-if="calculated.length"
        class="divide-y divide-default rounded-lg bg-elevated/50 px-3 text-sm"
        aria-live="polite"
      >
        <div v-for="c in calculated" :key="c.id" class="flex justify-between gap-4 py-2">
          <dt class="text-muted">{{ c.name }}</dt>
          <dd class="font-medium tabular-nums">{{ c.text || '–' }}</dd>
        </div>
      </dl>
      <slot name="before-send" :last="last" />
      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <UButton
          v-if="at > 0"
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
          :trailing-icon="last ? undefined : 'i-lucide-arrow-right'"
          size="lg"
          class="justify-center"
          :loading="sending"
          @click="next"
        />
      </div>
      <slot name="after-send" :last="last" />
    </div>
  </div>
</template>
