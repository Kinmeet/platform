<script setup lang="ts">
// A condition built by choosing (ADR-0011): which earlier question to look at, how to compare it,
// and with what. The first list offers only questions that come earlier, and the second only the
// comparisons that suit the first. Groups nest up to the engine's limit.
import {
  DEFAULT_LIMITS,
  OTHER,
  kindOfQuestion,
  operatorsFor,
  type Comparison,
  type Condition,
  type Operand,
  type Operator,
  type Question,
} from '#shared/forms/engine'

const props = withDefaults(
  defineProps<{
    /** The questions this condition may read. */
    questions: Question[]
    depth?: number
  }>(),
  { depth: 1 },
)
const model = defineModel<Condition | undefined>()
const { t } = useI18n()
// The engine refuses conditions nested deeper than this.
const MOST_DEPTH = DEFAULT_LIMITS.conditionDepth

type Mode = 'all' | 'any' | 'none'
const mode = computed<Mode>(() =>
  !model.value ? 'all' : 'any' in model.value ? 'any' : 'none' in model.value ? 'none' : 'all',
)
const parts = computed<Condition[]>(() => {
  const c = model.value
  if (!c) return []
  if ('all' in c) return c.all
  if ('any' in c) return c.any
  if ('none' in c) return c.none
  return [c]
})
const isGroup = (c: Condition) => 'all' in c || 'any' in c || 'none' in c
const uid = useId()
/** Removes one part; focus goes to the part now in its place, else the one before, else Add. */
function removePart(i: number) {
  setPart(i, undefined)
  void focusFirst(`${uid}-remove-${i}`, `${uid}-remove-${i - 1}`, `${uid}-add`)
}
function write(next: Condition[], as: Mode = mode.value) {
  model.value = !next.length && props.depth === 1 ? undefined : ({ [as]: next } as Condition)
}
const setPart = (i: number, c: Condition | undefined) =>
  write(c ? parts.value.map((x, j) => (j === i ? c : x)) : parts.value.filter((_, j) => j !== i))

const byId = computed(() => new Map(props.questions.map((q) => [q.id, q])))
const subjects = computed(() =>
  props.questions.map((q) => ({ value: q.id, label: formsQuestionName(q, t) })),
)
const modes = computed(() =>
  (['all', 'any', 'none'] as const).map((m) => ({
    value: m,
    label: t(`forms.builder.logic.mode_${m}`),
  })),
)
const asComparison = (c: Condition) => c as Comparison
const subjectOf = (c: Comparison) =>
  'answer' in c.left ? byId.value.get(c.left.answer) : undefined
const subjectId = (c: Comparison) => ('answer' in c.left ? c.left.answer : undefined)
const operators = (c: Comparison) => {
  const q = subjectOf(c)
  return (q ? operatorsFor(kindOfQuestion(q)) : [c.op]).map((op) => ({
    value: op,
    label: t(`forms.builder.operators.${op}`),
  }))
}
const MANY: Operator[] = ['any-of', 'includes-any', 'includes-all']
const NOTHING: Operator[] = ['answered', 'empty']

function blank(): Comparison {
  const q = props.questions.at(-1)
  return fresh(q, q ? operatorsFor(kindOfQuestion(q))[0]! : 'answered')
}
/** A comparison of this question with an empty right-hand side that suits it. */
function fresh(q: Question | undefined, op: Operator): Comparison {
  const left: Operand = { answer: q?.id ?? '' }
  if (!q || NOTHING.includes(op)) return { left, op }
  if (MANY.includes(op)) return { left, op, right: [] }
  const kind = kindOfQuestion(q)
  if (op === 'between') return { left, op, right: [{ value: 0 }, { value: 0 }] }
  if (op === 'count-at-least') return { left, op, right: { value: 1 } }
  if (op === 'within-days') return { left, op, right: { today: true }, days: 7 }
  if (kind === 'number') return { left, op, right: { value: 0 } }
  if (kind === 'date') return { left, op, right: { today: true } }
  if (q.type === 'yesno' || q.type === 'consent') return { left, op, right: { value: true } }
  if (kind === 'single' || kind === 'multiple')
    return { left, op, right: { option: q.options?.[0]?.id ?? '' } }
  return { left, op, right: { value: '' } }
}
function chooseSubject(i: number, id: string) {
  const q = byId.value.get(id)
  if (q) setPart(i, fresh(q, operatorsFor(kindOfQuestion(q))[0]!))
}
const options = (q: Question | undefined) => [
  ...(q?.options ?? []).map((o, n) => ({
    value: o.id,
    label: o.label || t('forms.builder.details.option_n', { n: n + 1 }),
  })),
  ...(q?.allowOther ? [{ value: OTHER, label: t('forms.fill.other_option') }] : []),
]
const truth = computed(() => [
  { value: 'yes', label: t('forms.fill.yes') },
  { value: 'no', label: t('forms.fill.no') },
])

type RightKind = 'none' | 'option' | 'options' | 'truth' | 'number' | 'between' | 'date' | 'text'
function rightKind(c: Comparison): RightKind {
  const q = subjectOf(c)
  if (!q || NOTHING.includes(c.op)) return 'none'
  if (MANY.includes(c.op)) return 'options'
  if (c.op === 'between') return 'between'
  if (c.op === 'count-at-least') return 'number'
  const kind = kindOfQuestion(q)
  if (kind === 'number') return 'number'
  if (kind === 'date') return 'date'
  if (q.type === 'yesno' || q.type === 'consent') return 'truth'
  if (kind === 'single' || kind === 'multiple') return 'option'
  return 'text'
}
const one = (c: Comparison) =>
  (Array.isArray(c.right) ? undefined : c.right) as Record<string, unknown> | undefined
const many = (c: Comparison) => (Array.isArray(c.right) ? c.right : []) as Record<string, unknown>[]
const isToday = (c: Comparison) => !!one(c) && 'today' in one(c)!
const optionOf = (c: Comparison) => {
  const option = one(c)?.option
  return typeof option === 'string' ? option : undefined
}
const numberOf = (value: unknown) => (typeof value === 'number' ? value : undefined)
</script>

<template>
  <div class="forms-condition">
    <USelect
      v-if="parts.length > 1 || depth > 1"
      :model-value="mode"
      :items="modes"
      size="sm"
      :aria-label="t('forms.builder.logic.mode')"
      class="forms-condition__mode"
      @update:model-value="write(parts, $event as Mode)"
    />
    <div
      v-for="(part, i) in parts"
      :key="i"
      class="forms-condition__part"
      role="group"
      :aria-label="
        t(isGroup(part) ? 'forms.builder.logic.group_n' : 'forms.builder.logic.condition_n', {
          n: i + 1,
        })
      "
    >
      <div v-if="isGroup(part)" class="forms-condition__row">
        <FormsBuilderCondition
          class="grow"
          :model-value="part"
          :questions="questions"
          :depth="depth + 1"
          @update:model-value="setPart(i, $event)"
        />
        <UButton
          :id="`${uid}-remove-${i}`"
          icon="i-lucide-x"
          variant="ghost"
          size="xs"
          :aria-label="t('forms.builder.logic.remove_group_n', { n: i + 1 })"
          @click="removePart(i)"
        />
      </div>
      <div v-else class="forms-condition__row">
        <USelect
          class="forms-condition__subject"
          :model-value="subjectId(asComparison(part))"
          :items="subjects"
          size="sm"
          :placeholder="t('forms.builder.logic.choose_question')"
          :aria-label="t('forms.builder.logic.question')"
          @update:model-value="chooseSubject(i, String($event))"
        />
        <USelect
          :model-value="asComparison(part).op"
          :items="operators(asComparison(part))"
          size="sm"
          :aria-label="t('forms.builder.logic.comparison')"
          @update:model-value="setPart(i, fresh(subjectOf(asComparison(part)), $event as Operator))"
        />
        <USelect
          v-if="rightKind(asComparison(part)) === 'option'"
          :model-value="optionOf(asComparison(part))"
          :items="options(subjectOf(asComparison(part)))"
          size="sm"
          :aria-label="t('forms.builder.logic.value')"
          @update:model-value="
            setPart(i, { ...asComparison(part), right: { option: String($event) } })
          "
        />
        <UCheckboxGroup
          v-else-if="rightKind(asComparison(part)) === 'options'"
          :model-value="many(asComparison(part)).map((o) => String(o.option))"
          :items="options(subjectOf(asComparison(part)))"
          :legend="t('forms.builder.logic.value')"
          size="sm"
          @update:model-value="
            setPart(i, {
              ...asComparison(part),
              right: ($event as string[]).map((option) => ({ option })),
            })
          "
        />
        <USelect
          v-else-if="rightKind(asComparison(part)) === 'truth'"
          :model-value="one(asComparison(part))?.value === false ? 'no' : 'yes'"
          :items="truth"
          size="sm"
          :aria-label="t('forms.builder.logic.value')"
          @update:model-value="
            setPart(i, { ...asComparison(part), right: { value: $event === 'yes' } })
          "
        />
        <UInputNumber
          v-else-if="rightKind(asComparison(part)) === 'number'"
          :model-value="numberOf(one(asComparison(part))?.value)"
          size="sm"
          :aria-label="t('forms.builder.logic.value')"
          @update:model-value="setPart(i, { ...asComparison(part), right: { value: $event ?? 0 } })"
        />
        <template v-else-if="rightKind(asComparison(part)) === 'between'">
          <UInputNumber
            v-for="n in [0, 1]"
            :key="n"
            :model-value="numberOf(many(asComparison(part))[n]?.value)"
            size="sm"
            :aria-label="t(n ? 'forms.builder.logic.to' : 'forms.builder.logic.from')"
            @update:model-value="
              setPart(i, {
                ...asComparison(part),
                right: many(asComparison(part)).map((o, k) =>
                  k === n ? { value: $event ?? 0 } : o,
                ) as Operand[],
              })
            "
          />
        </template>
        <template v-else-if="rightKind(asComparison(part)) === 'date'">
          <UInputNumber
            v-if="asComparison(part).op === 'within-days'"
            :model-value="asComparison(part).days"
            :min="0"
            size="sm"
            :aria-label="t('forms.builder.logic.days')"
            @update:model-value="setPart(i, { ...asComparison(part), days: $event ?? 0 })"
          />
          <USelect
            :model-value="isToday(asComparison(part)) ? 'today' : 'date'"
            :items="[
              { value: 'today', label: t('forms.builder.logic.today') },
              { value: 'date', label: t('forms.builder.logic.a_date') },
            ]"
            size="sm"
            :aria-label="t('forms.builder.logic.compare_with')"
            @update:model-value="
              setPart(i, {
                ...asComparison(part),
                right: $event === 'today' ? { today: true } : { value: '' },
              })
            "
          />
          <!-- Day, month and year in the site's own field, never the browser's picker (B27). -->
          <FormsDateInput
            v-if="!isToday(asComparison(part))"
            :model-value="String(one(asComparison(part))?.value ?? '')"
            size="sm"
            :aria-label="t('forms.builder.logic.value')"
            :name="t('forms.builder.logic.value')"
            @update:model-value="setPart(i, { ...asComparison(part), right: { value: $event } })"
          />
        </template>
        <UInput
          v-else-if="rightKind(asComparison(part)) === 'text'"
          :model-value="String(one(asComparison(part))?.value ?? '')"
          size="sm"
          :aria-label="t('forms.builder.logic.value')"
          @update:model-value="
            setPart(i, { ...asComparison(part), right: { value: String($event) } })
          "
        />
        <UButton
          :id="`${uid}-remove-${i}`"
          icon="i-lucide-x"
          variant="ghost"
          size="xs"
          :aria-label="t('forms.builder.logic.remove_n', { n: i + 1 })"
          @click="removePart(i)"
        />
      </div>
    </div>
    <div class="forms-condition__actions">
      <UButton
        v-if="questions.length"
        :id="`${uid}-add`"
        icon="i-lucide-plus"
        size="sm"
        variant="outline"
        :label="t('forms.builder.logic.add')"
        @click="write([...parts, blank()])"
      />
      <UButton
        v-if="questions.length && parts.length && depth < MOST_DEPTH"
        size="sm"
        variant="ghost"
        :label="t('forms.builder.logic.add_group')"
        @click="write([...parts, { any: [blank()] }])"
      />
      <p v-if="!questions.length" class="forms-settings__note">
        {{ t('forms.builder.logic.no_earlier') }}
      </p>
    </div>
  </div>
</template>
