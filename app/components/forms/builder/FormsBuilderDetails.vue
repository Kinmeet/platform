<script setup lang="ts">
// The details of whatever is chosen in the outline: the form's own words, a page, a question or
// a block of text. Typing in one box is one undo step. Everything an admin writes here is stored
// as text and shown as text, never as HTML.
import {
  CHOICE_TYPES,
  change,
  earlier,
  find,
  keyFrom,
  nextOptionId,
} from '#shared/forms/builder/edit'
import { problemKey, type AnyProblem } from '#shared/forms/builder/problems'
import { classesFor } from '#shared/forms/policy'
import type {
  Condition,
  Content,
  DataClass,
  Definition,
  Ending,
  Group,
  Page,
  Question,
  Route,
} from '#shared/forms/engine'

const props = defineProps<{
  selected: string
  problems: Map<string, AnyProblem[]>
  locked: boolean
  /** Whether the form has ever been published: from then on a question's export key stays put. */
  published?: boolean
}>()
const draft = inject(FORM_DRAFT)!
const { t } = useI18n()

const def = computed(() => draft.definition.value)
const found = computed(() => (props.selected === 'form' ? null : find(def.value, props.selected)))
const page = computed(() => (found.value?.kind === 'page' ? found.value.page : null))
const question = computed(() =>
  (found.value?.kind === 'item' || found.value?.kind === 'inner') &&
  found.value.item.kind === 'question'
    ? found.value.item
    : null,
)
const group = computed(() =>
  found.value?.kind === 'item' && found.value.item.kind === 'group' ? found.value.item : null,
)
const calculation = computed(
  () => def.value.calculations?.find((c) => c.id === props.selected) ?? null,
)
const content = computed(() =>
  found.value?.kind === 'item' && found.value.item.kind === 'content' ? found.value.item : null,
)
const ending = computed(() => def.value.endings?.find((e) => e.id === props.selected) ?? null)
const shown = computed(() => props.problems.get(props.selected) ?? [])
const uid = useId()
const rowId = (part: string, n: number | string) => `${uid}-${part}-${n}`

// ---- logic: when something is shown, and where a page leads ----
const before = computed(() => (found.value ? earlier(def.value, props.selected) : []))
const pageIndex = computed(() => (found.value?.kind === 'page' ? found.value.pageIndex : 0))
const sentence = (c: Condition | undefined) =>
  c ? formsConditionSentence(c, def.value, t) : t('forms.builder.logic.always')
function setVisible(c: Condition | undefined) {
  edit<Page | Question | Content | Group>((target) => {
    if (c) target.visibleWhen = c
    else delete target.visibleWhen
  })
}
const routeQuestions = computed(() => [
  ...before.value,
  ...(page.value?.items.flatMap((i) =>
    i.kind === 'question' ? [i] : i.kind === 'row' ? i.items : [],
  ) ?? []),
])
const targets = computed(() => [
  ...def.value.pages.slice(pageIndex.value + 1).map((p, i) => ({
    value: `page:${p.id}`,
    label: p.title.trim() || t('forms.fill.page_n', { n: pageIndex.value + i + 2 }),
  })),
  ...(def.value.endings ?? []).map((e) => ({
    value: `ending:${e.id}`,
    label: t('forms.builder.routes.ending', { title: e.title.trim() || t('forms.fill.untitled') }),
  })),
])
function setRoutes(routes: Route[]) {
  edit<Page>((p) => {
    if (routes.length) p.routes = routes
    else delete p.routes
  })
}
function addRoute() {
  const first = targets.value[0]
  if (first)
    setRoutes([
      ...(page.value?.routes ?? []),
      { when: { all: [] }, to: formsRouteTarget(first.value) },
    ])
}
const setRoute = (i: number, patch: Partial<Route>) =>
  setRoutes((page.value?.routes ?? []).map((r, j) => (j === i ? { ...r, ...patch } : r)))

// ---- endings ----
function editEnding(fn: (e: Ending) => void, field?: string) {
  const next = structuredClone(toRaw(def.value))
  const target = next.endings?.find((e) => e.id === props.selected)
  if (!target) return
  fn(target)
  draft.apply({ definition: next }, field ? `${props.selected}:${field}` : undefined)
}

/**
 * The classes this question may carry: its type's minimum or more sensitive, never special
 * category (the purposes forbid it). The policy refuses anything lower on publish as well.
 */
const classItems = computed(() => {
  if (!question.value) return []
  const allowed = classesFor(question.value.type)
  // A draft saved before the floor may hold a class below it: show it, so the select isn't
  // blank, and the problem beside it says to choose another.
  const current = question.value.dataClass
  const values = allowed.includes(current) ? allowed : [current, ...allowed]
  return values.map((value) => ({ value, label: t(`forms.builder.classes.${value}`) }))
})

function edit<T extends Page | Question | Content | Group>(
  fn: (target: T) => void,
  field?: string,
) {
  draft.apply(
    { definition: change<T>(def.value, props.selected, fn) },
    field ? `${props.selected}:${field}` : undefined,
  )
}
const editPage = (fn: (p: Page) => void, field?: string) => edit<Page>(fn, field)
const editQuestion = (fn: (q: Question) => void, field?: string) => edit<Question>(fn, field)
const editContent = (fn: (c: Content) => void, field?: string) => edit<Content>(fn, field)
const editGroup = (fn: (g: Group) => void, field?: string) => edit<Group>(fn, field)
function setGroupLabel(value: string) {
  editGroup((g) => {
    g.label = value
    // As for questions, the export name stays put once the form has been published.
    if (!props.published) g.key = keyFrom(def.value, value || 'group', g.id)
  }, 'label')
}
/** An empty box takes the limit away; the least is never below none. */
function setLimit(which: 'min' | 'max', value: number | null | undefined) {
  editGroup((g) => {
    if (value === null || value === undefined || Number.isNaN(value))
      Reflect.deleteProperty(g, which)
    else g[which] = Math.max(0, Math.round(value))
  }, which)
}
function setRules(rules: Question['validation'], field: string) {
  editQuestion((q) => {
    if (rules) q.validation = rules
    else delete q.validation
  }, field)
}

function setOptional<T extends object>(target: T, key: keyof T, value: string) {
  if (value === '') Reflect.deleteProperty(target, key)
  else (target as Record<keyof T, unknown>)[key] = value
}
function setPresentation(
  key: 'title' | 'introduction' | 'submitLabel' | 'confirmation',
  value: string,
) {
  const next: Definition = { ...def.value, presentation: { ...def.value.presentation } }
  setOptional(next.presentation!, key, value)
  draft.apply({ definition: next }, `form:${key}`)
}
function setLabel(value: string) {
  edit<Question>((q) => {
    q.label = value
    // The export name follows the wording until the form is first published; after that it stays,
    // so one question keeps one column across versions (Theo, #182).
    if (!props.published) q.key = keyFrom(def.value, value || q.type.replace(/\W+/g, '_'), q.id)
  }, 'label')
}
function setAllowOther(on: boolean) {
  edit<Question>((q) => {
    if (on) q.allowOther = true
    else delete q.allowOther
  })
}
function addOption() {
  edit<Question>((q) => {
    q.options = [...(q.options ?? []), { id: nextOptionId(q), label: '' }]
  })
}
function setOption(id: string, label: string) {
  edit<Question>((q) => {
    const option = q.options?.find((o) => o.id === id)
    if (option) option.label = label
  }, `option:${id}`)
}
function moveOption(index: number, by: number) {
  edit<Question>((q) => {
    const options = [...(q.options ?? [])]
    const [moved] = options.splice(index, 1)
    if (moved) options.splice(index + by, 0, moved)
    q.options = options
  })
  const to = index + by
  const [same, other] = by < 0 ? ['up', 'down'] : ['down', 'up']
  void focusFirst(rowId(`option-${same}`, to), rowId(`option-${other}`, to))
}
function removeOption(id: string) {
  const at = (question.value?.options ?? []).findIndex((o) => o.id === id)
  edit<Question>((q) => {
    q.options = (q.options ?? []).filter((o) => o.id !== id)
  })
  // The option now in its place, else the one before, else adding one.
  void focusFirst(rowId('option', at), rowId('option', at - 1), rowId('option', 'add'))
}
function removeRoute(i: number) {
  setRoutes((page.value?.routes ?? []).filter((_, j) => j !== i))
  void focusFirst(rowId('route', i), rowId('route', i - 1), rowId('route', 'add'))
}
const problemTitle = (problem: AnyProblem) =>
  t('forms.builder.problem_title', {
    level: t(`forms.builder.problem_level.${problem.level}`),
    text: t(problemKey(problem), problem.params ?? {}),
  })
</script>

<template>
  <section class="forms-details" aria-labelledby="forms-details-heading">
    <ul v-if="shown.length" class="forms-details__problems">
      <li v-for="(problem, n) in shown" :key="n">
        <UAlert
          :color="problem.level === 'error' ? 'error' : 'warning'"
          :icon="problem.level === 'error' ? 'i-lucide-circle-x' : 'i-lucide-triangle-alert'"
          variant="subtle"
          :title="problemTitle(problem)"
        />
      </li>
    </ul>

    <fieldset :disabled="locked" class="forms-details__fields">
      <template v-if="selected === 'form'">
        <h2 id="forms-details-heading">{{ t('forms.builder.details.form') }}</h2>
        <UFormField
          :label="t('forms.builder.details.title')"
          :help="t('forms.builder.details.title_help')"
        >
          <UInput
            :model-value="def.presentation?.title ?? ''"
            class="w-full"
            @update:model-value="setPresentation('title', String($event))"
          />
        </UFormField>
        <UFormField :label="t('forms.builder.details.introduction')">
          <UTextarea
            :model-value="def.presentation?.introduction ?? ''"
            autoresize
            class="w-full"
            @update:model-value="setPresentation('introduction', String($event))"
          />
        </UFormField>
        <UFormField
          :label="t('forms.builder.details.submit_label')"
          :help="t('forms.builder.details.submit_label_help')"
        >
          <UInput
            :model-value="def.presentation?.submitLabel ?? ''"
            class="w-full"
            @update:model-value="setPresentation('submitLabel', String($event))"
          />
        </UFormField>
        <UFormField
          :label="t('forms.builder.details.confirmation')"
          :help="t('forms.builder.details.confirmation_help')"
        >
          <UTextarea
            :model-value="def.presentation?.confirmation ?? ''"
            autoresize
            class="w-full"
            @update:model-value="setPresentation('confirmation', String($event))"
          />
        </UFormField>
      </template>

      <template v-else-if="page">
        <h2 id="forms-details-heading">{{ t('forms.builder.details.page') }}</h2>
        <UFormField :label="t('forms.builder.details.page_title')">
          <UInput
            :model-value="page.title"
            class="w-full"
            @update:model-value="editPage((p) => (p.title = String($event)), 'title')"
          />
        </UFormField>
        <UFormField
          :label="t('forms.builder.details.help')"
          :help="t('forms.builder.details.help_help')"
        >
          <UTextarea
            :model-value="page.help ?? ''"
            autoresize
            class="w-full"
            @update:model-value="editPage((p) => setOptional(p, 'help', String($event)), 'help')"
          />
        </UFormField>
        <UFormField
          v-if="pageIndex > 0"
          :label="t('forms.builder.logic.shown_when')"
          :help="sentence(page.visibleWhen)"
        >
          <FormsBuilderCondition
            :model-value="page.visibleWhen"
            :questions="before"
            @update:model-value="setVisible"
          />
        </UFormField>
        <fieldset class="forms-details__options">
          <legend>{{ t('forms.builder.routes.heading') }}</legend>
          <p class="forms-settings__note">
            {{ t(targets.length ? 'forms.builder.routes.help' : 'forms.builder.routes.help_last') }}
          </p>
          <div v-for="(route, i) in page.routes ?? []" :key="i" class="forms-route">
            <div class="forms-details__option">
              <USelect
                :id="rowId('route', i)"
                :model-value="formsTargetOf(route)"
                :items="targets"
                class="grow"
                :aria-label="t('forms.builder.routes.go_to_n', { n: i + 1 })"
                @update:model-value="setRoute(i, { to: formsRouteTarget(String($event)) })"
              />
              <UButton
                icon="i-lucide-x"
                variant="ghost"
                size="xs"
                :aria-label="t('forms.builder.routes.remove_n', { n: i + 1 })"
                @click="removeRoute(i)"
              />
            </div>
            <p>{{ t('forms.builder.routes.when', { what: sentence(route.when) }) }}</p>
            <FormsBuilderCondition
              :model-value="route.when"
              :questions="routeQuestions"
              @update:model-value="setRoute(i, { when: $event ?? { all: [] } })"
            />
          </div>
          <UButton
            v-if="targets.length"
            :id="rowId('route', 'add')"
            icon="i-lucide-plus"
            variant="outline"
            :label="t('forms.builder.routes.add')"
            @click="addRoute"
          />
        </fieldset>
      </template>

      <template v-else-if="question">
        <h2 id="forms-details-heading">
          {{
            t('forms.builder.details.question', { type: t(`forms.builder.types.${question.type}`) })
          }}
        </h2>
        <UFormField :label="t('forms.builder.details.label')" required>
          <UInput
            :model-value="question.label"
            class="w-full"
            @update:model-value="setLabel(String($event))"
          />
        </UFormField>
        <UFormField
          :label="t('forms.builder.details.help')"
          :help="t('forms.builder.details.help_help')"
        >
          <UTextarea
            :model-value="question.help ?? ''"
            autoresize
            class="w-full"
            @update:model-value="
              editQuestion((q) => setOptional(q, 'help', String($event)), 'help')
            "
          />
        </UFormField>
        <UCheckbox
          v-if="typeof question.required !== 'object'"
          :model-value="question.required === true"
          :label="t('forms.builder.details.required')"
          @update:model-value="editQuestion((q) => (q.required = $event === true))"
        />
        <p v-else>{{ t('forms.builder.details.required_when') }}</p>

        <fieldset v-if="CHOICE_TYPES.includes(question.type)" class="forms-details__options">
          <legend>{{ t('forms.builder.details.options') }}</legend>
          <ol>
            <li
              v-for="(option, n) in question.options ?? []"
              :key="option.id"
              class="forms-details__option"
            >
              <UInput
                :id="rowId('option', n)"
                :model-value="option.label"
                :aria-label="t('forms.builder.details.option_n', { n: n + 1 })"
                class="grow"
                @update:model-value="setOption(option.id, String($event))"
              />
              <UButton
                :id="rowId('option-up', n)"
                icon="i-lucide-arrow-up"
                variant="ghost"
                size="xs"
                :disabled="n === 0"
                :aria-label="t('forms.builder.details.option_up', { n: n + 1 })"
                @click="moveOption(n, -1)"
              />
              <UButton
                :id="rowId('option-down', n)"
                icon="i-lucide-arrow-down"
                variant="ghost"
                size="xs"
                :disabled="n === (question.options?.length ?? 0) - 1"
                :aria-label="t('forms.builder.details.option_down', { n: n + 1 })"
                @click="moveOption(n, 1)"
              />
              <UButton
                icon="i-lucide-trash-2"
                variant="ghost"
                size="xs"
                color="error"
                :aria-label="t('forms.builder.details.option_remove', { n: n + 1 })"
                @click="removeOption(option.id)"
              />
            </li>
          </ol>
          <UButton
            :id="rowId('option', 'add')"
            icon="i-lucide-plus"
            variant="outline"
            :label="t('forms.builder.details.option_add')"
            @click="addOption"
          />
          <UCheckbox
            v-if="question.type !== 'choice.ranking'"
            :model-value="question.allowOther === true"
            :label="t('forms.builder.details.allow_other')"
            :description="t('forms.builder.details.allow_other_help')"
            @update:model-value="setAllowOther($event === true)"
          />
        </fieldset>

        <FormsBuilderRules :question="question" @change="setRules" />

        <UFormField
          :label="t('forms.builder.logic.shown_when')"
          :help="sentence(question.visibleWhen)"
        >
          <FormsBuilderCondition
            :model-value="question.visibleWhen"
            :questions="before"
            @update:model-value="setVisible"
          />
        </UFormField>
        <UFormField
          :label="t('forms.builder.details.class')"
          :help="t(`forms.builder.classes_help.${question.dataClass}`)"
        >
          <USelect
            :model-value="question.dataClass"
            :items="classItems"
            class="w-full"
            @update:model-value="editQuestion((q) => (q.dataClass = $event as DataClass))"
          />
        </UFormField>
        <p class="forms-details__key">
          {{ t('forms.builder.details.key', { key: question.key }) }}
        </p>
      </template>

      <template v-else-if="group">
        <h2 id="forms-details-heading">{{ t('forms.builder.kinds.group') }}</h2>
        <p class="forms-settings__note">{{ t('forms.builder.group.help') }}</p>
        <UFormField :label="t('forms.builder.group.label')" required>
          <UInput
            :model-value="group.label"
            class="w-full"
            @update:model-value="setGroupLabel(String($event))"
          />
        </UFormField>
        <UFormField
          :label="t('forms.builder.details.help')"
          :help="t('forms.builder.details.help_help')"
        >
          <UTextarea
            :model-value="group.help ?? ''"
            autoresize
            class="w-full"
            @update:model-value="editGroup((g) => setOptional(g, 'help', String($event)), 'help')"
          />
        </UFormField>
        <div class="forms-details__pair">
          <UFormField
            :label="t('forms.builder.group.min')"
            :help="t('forms.builder.group.min_help')"
          >
            <UInputNumber
              :model-value="group.min"
              :min="0"
              class="w-32"
              @update:model-value="setLimit('min', $event)"
            />
          </UFormField>
          <UFormField
            :label="t('forms.builder.group.max')"
            :help="t('forms.builder.group.max_help')"
          >
            <UInputNumber
              :model-value="group.max"
              :min="1"
              class="w-32"
              @update:model-value="setLimit('max', $event)"
            />
          </UFormField>
        </div>
        <UFormField
          :label="t('forms.builder.logic.shown_when')"
          :help="sentence(group.visibleWhen)"
        >
          <FormsBuilderCondition
            :model-value="group.visibleWhen"
            :questions="before"
            @update:model-value="setVisible"
          />
        </UFormField>
        <p class="forms-details__key">
          {{ t('forms.builder.details.key', { key: group.key }) }}
        </p>
      </template>

      <FormsBuilderCalculation
        v-else-if="calculation"
        :calculation="calculation"
        :published="published"
      />

      <template v-else-if="content">
        <h2 id="forms-details-heading">{{ t('forms.builder.details.text_block') }}</h2>
        <UFormField
          :label="t('forms.builder.details.text')"
          :help="t('forms.builder.details.text_help')"
        >
          <UTextarea
            :model-value="content.text"
            autoresize
            class="w-full"
            @update:model-value="editContent((c) => (c.text = String($event)), 'text')"
          />
        </UFormField>
        <UFormField
          :label="t('forms.builder.logic.shown_when')"
          :help="sentence(content.visibleWhen)"
        >
          <FormsBuilderCondition
            :model-value="content.visibleWhen"
            :questions="before"
            @update:model-value="setVisible"
          />
        </UFormField>
      </template>

      <template v-else-if="ending">
        <h2 id="forms-details-heading">{{ t('forms.builder.endings.one') }}</h2>
        <p class="forms-settings__note">{{ t('forms.builder.endings.help') }}</p>
        <UFormField :label="t('forms.builder.endings.title')" required>
          <UInput
            :model-value="ending.title"
            class="w-full"
            @update:model-value="editEnding((e) => (e.title = String($event)), 'title')"
          />
        </UFormField>
        <UFormField :label="t('forms.builder.endings.message')">
          <UTextarea
            :model-value="ending.message ?? ''"
            autoresize
            class="w-full"
            @update:model-value="
              editEnding((e) => setOptional(e, 'message', String($event)), 'message')
            "
          />
        </UFormField>
        <UCheckbox
          :model-value="ending.submits"
          :label="t('forms.builder.endings.submits')"
          :description="t('forms.builder.endings.submits_help')"
          @update:model-value="editEnding((e) => (e.submits = $event === true))"
        />
      </template>

      <template v-else>
        <h2 id="forms-details-heading">{{ t('forms.builder.details.nothing') }}</h2>
      </template>
    </fieldset>
  </section>
</template>
