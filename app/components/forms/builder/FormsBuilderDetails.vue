<script setup lang="ts">
// The details of whatever is chosen in the outline: the form's own words, a page, a question, a
// repeating group, a calculation, a block of text or an ending. Each kind has its own panel; this
// finds what is chosen, shows its problems and locks the fields while the form can't be changed.
// Everything an admin writes is stored as text and shown as text, never as HTML.
import { find } from '#shared/forms/builder/edit'
import { problemKey, type AnyProblem } from '#shared/forms/builder/problems'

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
const pageIndex = computed(() => (found.value?.kind === 'page' ? found.value.pageIndex : 0))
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

const problemTitle = (problem: AnyProblem) =>
  t('forms.builder.problem_title', {
    level: t(`forms.builder.problem_level.${problem.level}`),
    text: t(problemKey(problem), problem.params ?? {}),
  })
</script>

<template>
  <!-- Every panel below renders the h2#forms-details-heading that names this section. -->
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
      <FormsBuilderFormDetails v-if="selected === 'form'" />
      <FormsBuilderPageDetails v-else-if="page" :page="page" :index="pageIndex" />
      <FormsBuilderQuestionDetails
        v-else-if="question"
        :question="question"
        :published="published"
      />
      <FormsBuilderGroupDetails v-else-if="group" :group="group" :published="published" />
      <FormsBuilderCalculation
        v-else-if="calculation"
        :calculation="calculation"
        :published="published"
      />
      <FormsBuilderContentDetails v-else-if="content" :content="content" />
      <FormsBuilderEndingDetails v-else-if="ending" :ending="ending" />
      <h2 v-else id="forms-details-heading">{{ t('forms.builder.details.nothing') }}</h2>
    </fieldset>
  </section>
</template>
