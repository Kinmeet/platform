<script setup lang="ts">
// One calculation: its name, what kind of value it gives, where it is shown, and its formula as
// rows ("Travel + Equipment × 2"), built by choosing what each row reads. A formula the rows can't
// show is kept exactly as it was written and only described here.
import { calculationInputs, changeCalculation, labelCalculation } from '#shared/forms/builder/edit'
import {
  OPERATIONS,
  expressionOf,
  formulaOf,
  type Formula,
  type FormulaRow,
  type Operation,
  type Term,
} from '#shared/forms/builder/formula'
import type { Calculation, CalculationType } from '#shared/forms/engine'

const props = defineProps<{
  calculation: Calculation
  /** Whether the form has ever been published: from then on the export name stays put. */
  published?: boolean
}>()
const draft = inject(FORM_DRAFT)!
const { t } = useI18n()

const def = computed(() => draft.definition.value)
const id = computed(() => props.calculation.id)
const NOWHERE = 'nowhere'
const VALUE = 'value'
/** The rows only ever give a number, so only the number kinds are offered. */
const FORMULA_TYPES: CalculationType[] = ['number', 'money', 'percent']

const formula = computed(() => formulaOf(props.calculation.expression))
const inputs = computed(() => calculationInputs(def.value, id.value))

function apply(fn: (c: Calculation) => void, field?: string) {
  draft.apply(
    { definition: changeCalculation(def.value, id.value, fn) },
    field ? `${id.value}:${field}` : undefined,
  )
}
function setLabel(label: string) {
  draft.apply(
    { definition: labelCalculation(def.value, id.value, label, !props.published) },
    `${id.value}:label`,
  )
}
function setFormula(next: Formula) {
  apply((c) => {
    c.expression = expressionOf(next)
  })
}

const typeItems = computed(() =>
  FORMULA_TYPES.map((value) => ({ value, label: t(`forms.builder.calculations.types.${value}`) })),
)
const pageItems = computed(() => [
  { value: NOWHERE, label: t('forms.builder.calculations.nowhere') },
  ...def.value.pages.map((p, i) => ({
    value: p.id,
    label: p.title.trim() || t('forms.fill.page_n', { n: i + 1 }),
  })),
])
function setPage(value: string) {
  apply((c) => {
    if (value === NOWHERE) delete c.page
    else c.page = value
  })
}

const opItems = computed(() =>
  OPERATIONS.map((value) => ({ value, label: t(`forms.builder.calculations.ops.${value}`) })),
)
const name = (label: string, fallback: string) => label.trim() || fallback
const termItems = computed(() => [
  ...inputs.value.questions.map((q) => ({
    value: `answer:${q.id}`,
    label: formsQuestionName(q, t),
  })),
  ...inputs.value.groups.flatMap(({ group, numbers }) => {
    const groupName = name(group.label, t('forms.fill.untitled'))
    return [
      {
        value: `count:${group.id}`,
        label: t('forms.builder.calculations.count', { group: groupName }),
      },
      ...numbers.map((q) => ({
        value: `sum:${group.id}:${q.id}`,
        label: t('forms.builder.calculations.sum', {
          question: formsQuestionName(q, t),
          group: groupName,
        }),
      })),
    ]
  }),
  ...inputs.value.calculations.map((c) => ({
    value: `calculation:${c.id}`,
    label: t('forms.builder.calculations.other', { name: c.label || c.key }),
  })),
  { value: VALUE, label: t('forms.builder.calculations.a_number') },
])
function termValue(term: Term): string {
  if ('answer' in term) return `answer:${term.answer}`
  if ('calculation' in term) return `calculation:${term.calculation}`
  if ('fn' in term && term.fn === 'sum') return `sum:${term.group}:${term.of}`
  if ('fn' in term && term.fn === 'count') return `count:${term.group}`
  return VALUE
}
function termOf(value: string, was: Term): Term {
  const [kind, a = '', b = ''] = value.split(':')
  if (kind === 'answer') return { answer: a }
  if (kind === 'calculation') return { calculation: a }
  if (kind === 'sum') return { fn: 'sum', group: a, of: b }
  if (kind === 'count') return { fn: 'count', group: a }
  return 'value' in was ? was : { value: 0 }
}
function changeRow(index: number, patch: Partial<FormulaRow>) {
  if (!formula.value) return
  setFormula({
    ...formula.value,
    rows: formula.value.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
  })
}
function addRow() {
  const f = formula.value
  if (!f) return
  setFormula({ ...f, rows: [...f.rows, { op: 'add', term: { value: 0 } }] })
  void focusFirst(rowId('op', f.rows.length))
}
const uid = useId()
const rowId = (part: string, i: number | 'add') => `${uid}-${part}-${i}`
function removeRow(index: number) {
  const f = formula.value
  if (!f || f.rows.length < 2) return
  const rows = f.rows.filter((_, i) => i !== index)
  // The first row has no sign.
  const [first, ...rest] = rows
  setFormula({ ...f, rows: [{ term: first!.term }, ...rest] })
  // The row now in its place, else the one before, else adding a row (Robin, #183).
  void focusFirst(rowId('remove', index), rowId('remove', index - 1), rowId('remove', 'add'))
}
const valueOf = (term: Term) => ('value' in term ? term.value : 0)
</script>

<template>
  <div class="forms-calculation">
    <h2 id="forms-details-heading">{{ t('forms.builder.calculations.one') }}</h2>
    <p class="forms-settings__note">{{ t('forms.builder.calculations.help') }}</p>
    <UFormField
      :label="t('forms.builder.calculations.label')"
      :help="t('forms.builder.calculations.label_help')"
      :required="calculation.page !== undefined"
    >
      <UInput
        :model-value="calculation.label ?? ''"
        class="w-full"
        @update:model-value="setLabel(String($event))"
      />
    </UFormField>
    <UFormField :label="t('forms.builder.calculations.type')">
      <USelect
        v-if="FORMULA_TYPES.includes(calculation.type)"
        :model-value="calculation.type"
        :items="typeItems"
        class="w-full"
        @update:model-value="apply((c) => (c.type = $event as CalculationType))"
      />
      <p v-else>{{ t(`forms.builder.calculations.types.${calculation.type}`) }}</p>
    </UFormField>
    <p v-if="calculation.type === 'money'" class="forms-settings__note">
      {{ t('forms.builder.calculations.money_note') }}
    </p>
    <UFormField
      :label="t('forms.builder.calculations.page')"
      :help="t('forms.builder.calculations.page_help')"
    >
      <USelect
        :model-value="calculation.page ?? NOWHERE"
        :items="pageItems"
        class="w-full"
        @update:model-value="setPage(String($event))"
      />
    </UFormField>

    <fieldset class="forms-details__options">
      <legend>{{ t('forms.builder.calculations.formula') }}</legend>
      <p v-if="!formula" class="forms-settings__note">
        {{ t('forms.builder.calculations.written_otherwise') }}
      </p>
      <template v-else>
        <p class="forms-settings__note">{{ t('forms.builder.calculations.formula_help') }}</p>
        <ol class="forms-formula">
          <li v-for="(row, i) in formula.rows" :key="i" class="forms-details__option">
            <USelect
              v-if="i > 0"
              :id="rowId('op', i)"
              :model-value="row.op ?? 'add'"
              :items="opItems"
              class="w-36"
              :aria-label="t('forms.builder.calculations.op_n', { n: i + 1 })"
              @update:model-value="changeRow(i, { op: $event as Operation })"
            />
            <USelect
              :model-value="termValue(row.term)"
              :items="termItems"
              class="grow"
              :aria-label="t('forms.builder.calculations.term_n', { n: i + 1 })"
              @update:model-value="changeRow(i, { term: termOf(String($event), row.term) })"
            />
            <UInputNumber
              v-if="'value' in row.term"
              :model-value="valueOf(row.term)"
              class="w-32"
              :aria-label="t('forms.builder.calculations.number_n', { n: i + 1 })"
              @update:model-value="changeRow(i, { term: { value: Number($event ?? 0) } })"
            />
            <UButton
              :id="rowId('remove', i)"
              icon="i-lucide-x"
              variant="ghost"
              size="xs"
              :disabled="formula.rows.length < 2"
              :aria-label="t('forms.builder.calculations.remove_n', { n: i + 1 })"
              @click="removeRow(i)"
            />
          </li>
        </ol>
        <UButton
          :id="rowId('remove', 'add')"
          icon="i-lucide-plus"
          variant="outline"
          :label="t('forms.builder.calculations.add_row')"
          @click="addRow"
        />
        <UCheckbox
          :model-value="formula.blankAsNothing"
          :label="t('forms.builder.calculations.blank')"
          :description="t('forms.builder.calculations.blank_help')"
          @update:model-value="setFormula({ ...formula, blankAsNothing: $event === true })"
        />
      </template>
    </fieldset>
    <p class="forms-details__key">
      {{ t('forms.builder.details.key', { key: calculation.key }) }}
    </p>
  </div>
</template>
