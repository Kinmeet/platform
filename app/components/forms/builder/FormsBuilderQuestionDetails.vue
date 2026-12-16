<script setup lang="ts">
// A question: its wording and help, whether it must be answered, its options, its checks, when it
// is shown, and how sensitive its answers are. The export name follows the wording until the form
// is first published.
import { CHOICE_TYPES, keyFrom, nextOptionId } from '#shared/forms/builder/edit'
import { classesFor } from '#shared/forms/policy'
import type { DataClass, Question } from '#shared/forms/engine'

const props = defineProps<{
  question: Question
  /** Whether the form has ever been published: from then on a question's export key stays put. */
  published?: boolean
}>()
const { def, t, edit, before, sentence, setVisible, setOptional } = useDetailsEdit(
  () => props.question.id,
)
const uid = useId()
const rowId = (part: string, n: number | string) => `${uid}-${part}-${n}`

const editQuestion = (fn: (q: Question) => void, field?: string) => edit<Question>(fn, field)

/**
 * The classes this question may carry: its type's minimum or more sensitive, never special
 * category (the purposes forbid it). The policy refuses anything lower on publish as well.
 */
const classItems = computed(() => {
  const allowed = classesFor(props.question.type)
  // A draft saved before the floor may hold a class below it: show it, so the select isn't
  // blank, and the problem beside it says to choose another.
  const current = props.question.dataClass
  const values = allowed.includes(current) ? allowed : [current, ...allowed]
  return values.map((value) => ({ value, label: t(`forms.builder.classes.${value}`) }))
})

function setRules(rules: Question['validation'], field: string) {
  editQuestion((q) => {
    if (rules) q.validation = rules
    else delete q.validation
  }, field)
}
function setLabel(value: string) {
  editQuestion((q) => {
    q.label = value
    // The export name follows the wording until the form is first published; after that it stays,
    // so one question keeps one column across versions (Theo, #182).
    if (!props.published) q.key = keyFrom(def.value, value || q.type.replace(/\W+/g, '_'), q.id)
  }, 'label')
}
function setAllowOther(on: boolean) {
  editQuestion((q) => {
    if (on) q.allowOther = true
    else delete q.allowOther
  })
}
function addOption() {
  editQuestion((q) => {
    q.options = [...(q.options ?? []), { id: nextOptionId(q), label: '' }]
  })
}
function setOption(id: string, label: string) {
  editQuestion((q) => {
    const option = q.options?.find((o) => o.id === id)
    if (option) option.label = label
  }, `option:${id}`)
}
function moveOption(index: number, by: number) {
  editQuestion((q) => {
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
  const at = (props.question.options ?? []).findIndex((o) => o.id === id)
  editQuestion((q) => {
    q.options = (q.options ?? []).filter((o) => o.id !== id)
  })
  // The option now in its place, else the one before, else adding one.
  void focusFirst(rowId('option', at), rowId('option', at - 1), rowId('option', 'add'))
}
</script>

<template>
  <h2 id="forms-details-heading">
    {{ t('forms.builder.details.question', { type: t(`forms.builder.types.${question.type}`) }) }}
  </h2>
  <UFormField :label="t('forms.builder.details.label')" required>
    <UInput
      :model-value="question.label"
      class="w-full"
      @update:model-value="setLabel(String($event))"
    />
  </UFormField>
  <UFormField :label="t('forms.builder.details.help')" :help="t('forms.builder.details.help_help')">
    <UTextarea
      :model-value="question.help ?? ''"
      autoresize
      class="w-full"
      @update:model-value="editQuestion((q) => setOptional(q, 'help', String($event)), 'help')"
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

  <UFormField :label="t('forms.builder.logic.shown_when')" :help="sentence(question.visibleWhen)">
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
