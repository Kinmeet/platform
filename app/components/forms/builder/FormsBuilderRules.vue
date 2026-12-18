<script setup lang="ts">
// The checks an answer must pass, for the rules that suit the question's type (RULES_FOR). A box
// left empty means no rule. Money is written in pounds and kept in whole pence, as answers are.
// Rules on files and free patterns are left to the definition: no purpose allows them yet.
import {
  PATTERNS,
  RULES_FOR,
  type PatternName,
  type Question,
  type Rule,
  type RuleName,
} from '#shared/forms/engine'

const props = defineProps<{ question: Question }>()
const emit = defineEmits<{ change: [rules: Rule[] | undefined, field: string] }>()
const { t } = useI18n()

const NUMBERS: RuleName[] = ['minLength', 'maxLength', 'min', 'max', 'minChosen', 'maxChosen']
const DATES: RuleName[] = ['minDate', 'maxDate']
const SHOWN: RuleName[] = [...NUMBERS, 'whole', ...DATES, 'pattern']
const NO_PATTERN = 'none'

const offered = computed(() =>
  SHOWN.filter((rule) => RULES_FOR[rule].includes(props.question.type)),
)
const money = computed(() => props.question.type === 'money')
const ruleOf = (name: RuleName) => props.question.validation?.find((r) => r.rule === name)

function set(name: RuleName, value: Rule['value'] | true | undefined) {
  const others = (props.question.validation ?? []).filter((r) => r.rule !== name)
  const kept = ruleOf(name)
  const rules =
    value === undefined
      ? others
      : [
          ...others,
          value === true
            ? { ...(kept?.message ? { message: kept.message } : {}), rule: name }
            : { ...(kept?.message ? { message: kept.message } : {}), rule: name, value },
        ]
  // Kept in the order the rules are offered, so the definition doesn't change with the clicks.
  rules.sort((a, b) => SHOWN.indexOf(a.rule) - SHOWN.indexOf(b.rule))
  emit('change', rules.length ? rules : undefined, `rule:${name}`)
}

const numberOf = (name: RuleName) => {
  const v = ruleOf(name)?.value
  if (typeof v !== 'number') return undefined
  return money.value && (name === 'min' || name === 'max') ? v / 100 : v
}
function setNumber(name: RuleName, value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return set(name, undefined)
  const inPence = money.value && (name === 'min' || name === 'max')
  set(name, inPence ? Math.round(value * 100) : value)
}
const dateOf = (name: RuleName) => {
  const v = ruleOf(name)?.value
  return typeof v === 'string' ? v : ''
}
/** A date counted from the day of answering, such as "no earlier than today", is kept as it is but can't be edited here. */
const fromToday = (name: RuleName) => {
  const v = ruleOf(name)?.value
  return !!v && typeof v === 'object' && !Array.isArray(v) && 'today' in v
}

const patternItems = computed(() => [
  { value: NO_PATTERN, label: t('forms.builder.rules.pattern_none') },
  ...(Object.keys(PATTERNS) as PatternName[]).map((value) => ({
    value,
    label: t(`forms.builder.rules.patterns.${value}`),
  })),
])
const patternOf = () => {
  const v = ruleOf('pattern')?.value
  return typeof v === 'string' ? v : NO_PATTERN
}
const setPattern = (value: string) => set('pattern', value === NO_PATTERN ? undefined : value)

const labelOf = (name: RuleName) =>
  t(
    money.value && (name === 'min' || name === 'max')
      ? `forms.builder.rules.names.${name}_money`
      : `forms.builder.rules.names.${name}`,
  )
</script>

<template>
  <fieldset v-if="offered.length" class="forms-details__options forms-rules">
    <legend>{{ t('forms.builder.rules.heading') }}</legend>
    <p class="forms-settings__note">{{ t('forms.builder.rules.help') }}</p>
    <template v-for="name in offered" :key="name">
      <UFormField v-if="NUMBERS.includes(name)" :label="labelOf(name)">
        <UInputNumber
          :model-value="numberOf(name)"
          :min="0"
          :step="money && (name === 'min' || name === 'max') ? 0.01 : 1"
          class="w-40"
          @update:model-value="setNumber(name, $event)"
        />
      </UFormField>
      <UCheckbox
        v-else-if="name === 'whole'"
        :model-value="!!ruleOf('whole')"
        :label="labelOf(name)"
        @update:model-value="set('whole', $event === true ? true : undefined)"
      />
      <UFormField v-else-if="DATES.includes(name)" :label="labelOf(name)">
        <p v-if="fromToday(name)">{{ t('forms.builder.rules.from_today') }}</p>
        <!-- Day, month and year in the site's own field, never the browser's picker (B27). -->
        <FormsDateInput
          v-else
          :aria-label="labelOf(name)"
          :name="labelOf(name)"
          :model-value="dateOf(name)"
          @update:model-value="set(name, $event || undefined)"
        />
      </UFormField>
      <UFormField v-else-if="name === 'pattern'" :label="labelOf(name)">
        <USelect
          :model-value="patternOf()"
          :items="patternItems"
          class="w-full"
          @update:model-value="setPattern(String($event))"
        />
      </UFormField>
    </template>
  </fieldset>
</template>
