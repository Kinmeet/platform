<script setup lang="ts">
// One question as a person answers it (ADR-0011). The value it gives is exactly what the engine
// checks and the server stores: an option's id for a choice, whole pence for money, a calendar
// date for a date. The builder's preview and the live form draw the same component. Question
// types no P3 purpose allows yet (files, records) say they can't be answered here.
import { OTHER, type Address, type Issue, type Question, type Value } from '#shared/forms/engine'

const props = defineProps<{
  question: Question
  required: boolean
  issues?: Issue[]
  other?: string
}>()
const emit = defineEmits<{ 'update:other': [text: string] }>()
const model = defineModel<Value>()
const { t } = useI18n()
const q = computed(() => props.question)
const TYPED = [
  'email',
  'phone',
  'url',
  'number',
  'money',
  'date',
  'time',
  'datetime',
  'consent',
  'rating',
  'scale',
]

const name = computed(() => q.value.label.trim() || t('forms.fill.untitled'))
// A set of radios or checkboxes is a fieldset named by its legend, so the question names the group.
const grouped = computed(() => ['choice.single', 'choice.multiple', 'yesno'].includes(q.value.type))
const error = computed(() => {
  const issue = props.issues?.[0]
  if (!issue) return undefined
  // An answer of the wrong kind is told what kind is wanted, where the type says it.
  if (issue.rule === 'type' && TYPED.includes(q.value.type))
    return t(`forms.issues.type_${q.value.type}`)
  return issue.message || t(`forms.issues.${issue.rule}`, issue.params ?? {})
})
const options = computed(() => [
  ...(q.value.options ?? []).map((o) => ({ value: o.id, label: o.label })),
  ...(q.value.allowOther ? [{ value: OTHER, label: t('forms.fill.other_option') }] : []),
])
const text = computed({
  get: () => (typeof model.value === 'string' ? model.value : ''),
  set: (v: string) => {
    model.value = v === '' ? undefined : v
  },
})
const list = computed({
  get: () => (Array.isArray(model.value) ? (model.value as string[]) : []),
  set: (v: string[]) => {
    model.value = v.length ? v : undefined
  },
})
const otherChosen = computed(() => model.value === OTHER || list.value.includes(OTHER))
const number = computed({
  get: () => (typeof model.value === 'number' ? model.value : undefined),
  set: (v: number | null | undefined) => {
    model.value = typeof v === 'number' && Number.isFinite(v) ? v : undefined
  },
})
// Money is typed in pounds and kept in whole pence.
const pounds = computed({
  get: () => (typeof model.value === 'number' ? model.value / 100 : undefined),
  set: (v: number | null | undefined) => {
    model.value = typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : undefined
  },
})

// A ranking starts in the order the options were written and is an answer once anything moves.
const ranking = computed(() =>
  list.value.length ? list.value : (q.value.options ?? []).map((o) => o.id),
)
function rank(index: number, by: number) {
  const next = [...ranking.value]
  const [id] = next.splice(index, 1)
  next.splice(index + by, 0, id!)
  model.value = next
}
const labelOf = (id: string) => q.value.options?.find((o) => o.id === id)?.label ?? id

const steps = computed(() => {
  const min = q.value.type === 'rating' ? 1 : (q.value.scale?.min ?? 0)
  const max = q.value.scale?.max ?? 5
  return Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i)
})

const address = computed(
  () =>
    (model.value && typeof model.value === 'object' && !Array.isArray(model.value)
      ? model.value
      : {}) as Partial<Address>,
)
function setAddress(key: keyof Address, value: string) {
  const next = { ...address.value, [key]: value || undefined }
  model.value = Object.values(next).some(Boolean) ? (next as Address) : undefined
}
const ADDRESS: (keyof Address)[] = ['line1', 'line2', 'town', 'county', 'postcode']
const AUTOCOMPLETE: Record<string, string> = {
  line1: 'address-line1',
  line2: 'address-line2',
  town: 'address-level2',
  county: 'address-level1',
  postcode: 'postal-code',
}

// Dates and times are typed with the browser's own controls, which give ISO values.
const datePart = computed(() => text.value.slice(0, 10))
const timePart = computed(() => text.value.slice(11, 16))
const setDateTime = (date: string, time: string) => {
  text.value = date ? `${date}T${time || '00:00'}` : ''
}
</script>

<template>
  <UFormField
    :label="q.type === 'consent' || grouped ? undefined : name"
    :help="q.type === 'consent' ? undefined : q.help"
    :required="required && q.type !== 'consent' && !grouped"
    :error="error"
  >
    <UInput v-if="q.type === 'text.short'" v-model="text" class="w-full" />
    <UTextarea
      v-else-if="q.type === 'text.long'"
      v-model="text"
      class="w-full"
      :rows="4"
      autoresize
    />
    <UInput
      v-else-if="q.type === 'email'"
      v-model="text"
      class="w-full"
      type="email"
      inputmode="email"
      autocomplete="email"
    />
    <UInput
      v-else-if="q.type === 'phone'"
      v-model="text"
      type="tel"
      inputmode="tel"
      autocomplete="tel"
    />
    <UInput
      v-else-if="q.type === 'url'"
      v-model="text"
      type="url"
      inputmode="url"
      placeholder="https://"
    />
    <UInputNumber v-else-if="q.type === 'number'" v-model="number" class="w-40" />
    <UInputNumber
      v-else-if="q.type === 'money'"
      v-model="pounds"
      class="w-40"
      :step="0.01"
      :format-options="{ style: 'currency', currency: 'GBP' }"
    />
    <UInput v-else-if="q.type === 'date'" v-model="text" type="date" class="w-48" />
    <UInput v-else-if="q.type === 'time'" v-model="text" type="time" class="w-32" />
    <div v-else-if="q.type === 'datetime'" class="flex flex-wrap items-center gap-2">
      <UInput
        type="date"
        class="w-48"
        :model-value="datePart"
        @update:model-value="setDateTime(String($event ?? ''), timePart)"
      />
      <UInput
        type="time"
        class="w-32"
        :aria-label="t('forms.fill.time')"
        :model-value="timePart"
        @update:model-value="setDateTime(datePart, String($event ?? ''))"
      />
    </div>
    <URadioGroup
      v-else-if="q.type === 'choice.single'"
      :legend="name"
      :ui="{ legend: required ? 'font-medium forms-required' : 'font-medium' }"
      :model-value="typeof model === 'string' ? model : undefined"
      :items="options"
      @update:model-value="model = $event as string"
    />
    <UCheckboxGroup
      v-else-if="q.type === 'choice.multiple'"
      v-model="list"
      :legend="name"
      :ui="{ legend: required ? 'font-medium forms-required' : 'font-medium' }"
      :items="options"
    />
    <USelectMenu
      v-else-if="q.type === 'choice.dropdown' && q.multiple"
      v-model="list"
      multiple
      class="w-full"
      :items="options"
      value-key="value"
      :placeholder="t('forms.fill.choose')"
    />
    <USelectMenu
      v-else-if="q.type === 'choice.dropdown'"
      class="w-full"
      :model-value="typeof model === 'string' ? model : undefined"
      :items="options"
      value-key="value"
      :placeholder="t('forms.fill.choose')"
      @update:model-value="model = $event as string"
    />
    <ol v-else-if="q.type === 'choice.ranking'" class="space-y-1.5">
      <li
        v-for="(id, i) in ranking"
        :key="id"
        class="flex items-center gap-2 rounded-md border border-default px-2 py-1"
      >
        <span class="w-5 text-sm tabular-nums text-muted">{{ i + 1 }}</span>
        <span class="min-w-0 flex-1 text-sm">{{ labelOf(id) }}</span>
        <UButton
          icon="i-lucide-arrow-up"
          size="sm"
          color="neutral"
          variant="ghost"
          :aria-label="t('forms.fill.rank_up', { name: labelOf(id) })"
          :disabled="i === 0"
          @click="rank(i, -1)"
        />
        <UButton
          icon="i-lucide-arrow-down"
          size="sm"
          color="neutral"
          variant="ghost"
          :aria-label="t('forms.fill.rank_down', { name: labelOf(id) })"
          :disabled="i === ranking.length - 1"
          @click="rank(i, 1)"
        />
      </li>
    </ol>
    <URadioGroup
      v-else-if="q.type === 'yesno'"
      :legend="name"
      :ui="{ legend: required ? 'font-medium forms-required' : 'font-medium' }"
      orientation="horizontal"
      :model-value="typeof model === 'boolean' ? String(model) : undefined"
      :items="[
        { value: 'true', label: t('forms.fill.yes') },
        { value: 'false', label: t('forms.fill.no') },
      ]"
      @update:model-value="model = $event === 'true'"
    />
    <div v-else-if="q.type === 'rating' || q.type === 'scale'" class="inline-block max-w-full">
      <div class="flex flex-wrap gap-1" role="radiogroup" :aria-label="name">
        <UButton
          v-for="n in steps"
          :key="n"
          :label="q.type === 'scale' ? String(n) : undefined"
          :icon="q.type === 'rating' ? 'i-lucide-star' : undefined"
          :aria-label="q.type === 'rating' ? t('forms.fill.stars', { count: n }, n) : undefined"
          role="radio"
          :aria-checked="model === n"
          size="sm"
          :color="
            (q.type === 'rating' ? typeof model === 'number' && n <= model : model === n)
              ? 'primary'
              : 'neutral'
          "
          :variant="
            (q.type === 'rating' ? typeof model === 'number' && n <= model : model === n)
              ? 'solid'
              : 'outline'
          "
          @click="model = model === n ? undefined : n"
        />
      </div>
      <p
        v-if="q.type === 'scale' && (q.scale?.minLabel || q.scale?.maxLabel)"
        class="mt-1 flex justify-between text-xs text-muted"
      >
        <span>{{ q.scale?.minLabel }}</span><span>{{ q.scale?.maxLabel }}</span>
      </p>
    </div>
    <div v-else-if="q.type === 'address'" class="space-y-2">
      <label v-for="part in ADDRESS" :key="part" class="block space-y-1">
        <span class="text-sm text-muted">{{ t(`forms.fill.address.${part}`) }}</span>
        <UInput
          :class="part === 'postcode' ? 'w-40' : 'w-full'"
          :model-value="address[part] ?? ''"
          :autocomplete="AUTOCOMPLETE[part]"
          @update:model-value="setAddress(part, String($event))"
        />
      </label>
    </div>
    <UCheckbox
      v-else-if="q.type === 'consent'"
      :model-value="model === true"
      :label="name"
      :description="q.help"
      :required="required"
      @update:model-value="model = $event === true ? true : undefined"
    />
    <p v-else class="rounded-md border border-dashed border-default px-3 py-2 text-sm text-muted">
      {{ t('forms.fill.not_here') }}
    </p>
    <UInput
      v-if="otherChosen"
      class="mt-2 w-full"
      :model-value="other ?? ''"
      :placeholder="t('forms.fill.other')"
      :aria-label="t('forms.fill.other')"
      @update:model-value="emit('update:other', String($event))"
    />
  </UFormField>
</template>
