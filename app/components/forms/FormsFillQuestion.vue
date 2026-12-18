<script setup lang="ts">
// One question as a person answers it (ADR-0011). The value it gives is exactly what the engine
// checks and the server stores: an option's id for a choice, whole pence for money, a calendar
// date for a date. The builder's preview and the live form draw the same component. Question
// types no P3 purpose allows yet (files, records) say they can't be answered here.
import {
  OTHER,
  OTHER_MAX,
  textLimit,
  type Address,
  type Question,
  type Value,
} from '#shared/forms/engine'

const props = defineProps<{
  question: Question
  required: boolean
  /** The engine's issues, or `server` for one only the server found. */
  issues?: ShownIssue[]
  other?: string
  /** The language the author's text is in, where it differs from the site's (WCAG 3.1.2). */
  textLang?: string
}>()
const emit = defineEmits<{ 'update:other': [text: string] }>()
const model = defineModel<Value>()
const { t } = useI18n()
const q = computed(() => props.question)

const name = computed(() => q.value.label.trim() || t('forms.fill.untitled'))
// The author's words carry their language; ours, and a stand-in name, stay in the site's.
const nameLang = computed(() => (q.value.label.trim() ? props.textLang : undefined))
// A set of radios or checkboxes, a scale, an address, a date or a time is a fieldset named by its
// legend, so the question names the group and every part in it (a date is typed in three parts).
// A consent box with a heading is a group too: the heading names it, as "Trustee rules" did
// before the engine, and the statement is the box's own label (#310).
const heading = computed(() => q.value.heading?.trim() || undefined)
const headed = computed(() => q.value.type === 'consent' && heading.value !== undefined)
const grouped = computed(
  () =>
    headed.value ||
    [
      'choice.single',
      'choice.multiple',
      'yesno',
      'rating',
      'scale',
      'address',
      'date',
      'time',
      'datetime',
    ].includes(q.value.type),
)
const uid = useId()
const error = computed(() => {
  const issue = props.issues?.[0]
  return issue ? issueMessage(t, issue, q.value.type) : undefined
})
// The author's own message for a rule is in their language; ours are in the site's.
const errorIsAuthors = computed(() => {
  const issue = props.issues?.[0]
  return !!issue && issueIsAuthors(issue, q.value.type)
})
const options = computed(() => [
  ...(q.value.options ?? []).map((o) => ({ value: o.id, label: o.label, authored: true })),
  ...(q.value.allowOther
    ? [{ value: OTHER, label: t('forms.fill.other_option'), authored: false }]
    : []),
])
const optionLang = (item: unknown) =>
  (item as { authored?: boolean }).authored ? props.textLang : undefined
const text = computed({
  get: () => (typeof model.value === 'string' ? model.value : ''),
  set: (v: string) => {
    model.value = v === '' ? undefined : v
  },
})
// A long answer says its limit under the hint and counts what's left near it, as before the
// engine (Robin, #158 and #159; #323). The engine says what the limit is, so the number people
// are told is the one they're checked against. A short answer and an "Other" box count the same
// way, without the line under the hint, so a limit is never news at Continue.
const limit = computed(() => textLimit(q.value))
const limitText = computed(() =>
  q.value.type === 'text.long' && limit.value !== undefined
    ? t('forms.fill.count_limit', { max: limit.value })
    : undefined,
)
// What the field's description says, so the control is described by it; the slot draws it.
const description = computed(
  () => [q.value.help, limitText.value].filter(Boolean).join(' ') || undefined,
)
// The status changes once typing pauses, so a screen reader says one count per pause instead of
// one per key. Leaving the last tenth clears it straight away.
const COUNT_PAUSE_MS = 750
const pauses = new Set<ReturnType<typeof setTimeout>>()
/** What's left of `max`, spoken and shown only in the last tenth, so typing isn't interrupted. */
function counter(max: () => number | undefined, value: () => string) {
  const count = computed(() => {
    const most = max()
    if (most === undefined) return ''
    const left = most - value().length
    if (left > Math.ceil(most / 10)) return ''
    return left >= 0
      ? t('forms.fill.count_left', { count: left }, left)
      : t('forms.fill.count_over', { count: -left }, -left)
  })
  const spoken = ref('')
  let pause: ReturnType<typeof setTimeout> | undefined
  watch(count, (now) => {
    if (pause) pauses.delete(pause)
    clearTimeout(pause)
    if (now === '') spoken.value = ''
    else {
      pause = setTimeout(() => (spoken.value = now), COUNT_PAUSE_MS)
      pauses.add(pause)
    }
  })
  return spoken
}
onBeforeUnmount(() => pauses.forEach(clearTimeout))
const list = computed({
  get: () => (Array.isArray(model.value) ? (model.value as string[]) : []),
  set: (v: string[]) => {
    model.value = v.length ? v : undefined
  },
})
const otherChosen = computed(() => model.value === OTHER || list.value.includes(OTHER))
const spoken = counter(
  () => limit.value,
  () => text.value,
)
const otherSpoken = counter(
  () => OTHER_MAX,
  () => props.other ?? '',
)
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
const moved = ref('')
// After a move the same button keeps focus, or the other one once it reaches an end, and the
// new place is said (Robin, #181).
async function rank(index: number, by: number) {
  const next = [...ranking.value]
  const [id] = next.splice(index, 1)
  next.splice(index + by, 0, id!)
  model.value = next
  const to = index + by
  moved.value = t('forms.fill.rank_moved', {
    name: labelOf(id!),
    n: to + 1,
    count: next.length,
  })
  await nextTick()
  const end = by < 0 ? to === 0 : to === next.length - 1
  const which = end ? (by < 0 ? 'down' : 'up') : by < 0 ? 'up' : 'down'
  document.getElementById(`${uid}-rank-${to}-${which}`)?.focus()
}
// Only an https address is ever a link, whatever reached the page (the engine refuses others).
const safeLink = computed(() => {
  const link = q.value.link
  return link && /^https:\/\//i.test(link.href) && link.label.trim() ? link : undefined
})
const labelOf = (id: string) => q.value.options?.find((o) => o.id === id)?.label ?? id

const steps = computed(() => {
  const min = q.value.type === 'rating' ? 1 : (q.value.scale?.min ?? 0)
  const max = q.value.scale?.max ?? 5
  return Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i)
})
// A rating or scale is a real radio group, so arrow keys move along it and the error and help
// are tied to it; the end labels are the first and last choices' descriptions (Robin, #181).
const stepItems = computed(() =>
  steps.value.map((n, i, all) => ({
    value: String(n),
    label: q.value.type === 'rating' ? t('forms.fill.stars', { count: n }, n) : String(n),
    description:
      q.value.type === 'scale'
        ? i === 0
          ? q.value.scale?.minLabel
          : i === all.length - 1
            ? q.value.scale?.maxLabel
            : undefined
        : undefined,
  })),
)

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
// A community name may be written in lower case on purpose, so only names get capitals.
const NAMES: readonly string[] = ['name', 'given-name', 'family-name']
const ADDRESS: (keyof Address)[] = ['line1', 'line2', 'town', 'county', 'postcode']
/** The parts an address needs (the engine's rule); the others are labelled optional. */
const ADDRESS_NEEDED: readonly (keyof Address)[] = ['line1', 'town', 'postcode']
const AUTOCOMPLETE: Record<string, string> = {
  line1: 'address-line1',
  line2: 'address-line2',
  town: 'address-level2',
  county: 'address-level1',
  postcode: 'postal-code',
}

// Dates and times are typed in Nuxt UI's fields (FormsDateInput, FormsTimeInput), which give the
// same ISO values the browser's controls did (B27). Either part may come first. Only both together
// make an answer; one on its own is kept as it is, so it is never taken for midnight or lost when
// the other is typed, and the engine says a date and a time are both needed ("2026-12-20" or
// "T18:30").
const datePart = computed(() =>
  /^\d{4}-\d{2}-\d{2}/.test(text.value) ? text.value.slice(0, 10) : '',
)
const timePart = computed(() => {
  const at = text.value.indexOf('T')
  return at === -1 ? '' : text.value.slice(at + 1, at + 6)
})
const setDateTime = (date: string, time: string) => {
  text.value = date && time ? `${date}T${time}` : date || (time ? `T${time}` : '')
}

// A grouped question draws its own fieldset, so the hint and the error sit under the question and
// above its choices, as on the site's forms before the engine (#308). Every part points at both.
const legendId = `${uid}-legend`
const hintId = `${uid}-hint`
const errorId = `${uid}-error`
const describedBy = computed(
  () =>
    // A headed consent box keeps its hint in its tile, where the box itself is described by it.
    [error.value ? errorId : '', q.value.help && !headed.value ? hintId : '']
      .filter(Boolean)
      .join(' ') || undefined,
)
// Required questions carry no visible mark (optional ones say so), so each control tells screen
// readers itself (B26). A group's radios and tick boxes say it through their own `required`.
const ariaRequired = computed(() => (props.required ? 'true' : undefined))
// A wrong answer gets a 4px error outline as well as its message, so it never relies on colour.
const invalidUi = computed(() => (error.value ? { base: 'ring-4 ring-error' } : undefined))
const choiceUi = computed(() => (error.value ? 'border-4 border-error' : undefined))
</script>

<template>
  <!-- A grouped question: the legend names it, then its hint, then its error, then its choices or
       parts, in reading order. The error and hint are tied to the group and to every part. The
       choices' own radio group (Nuxt UI's) is named by the legend and described by the same
       hint and error, and says when the answer is wrong, so VoiceOver, which may skip the outer
       group's description, still hears them where the arrow keys move (Robin, #313). -->
  <fieldset
    v-if="grouped"
    class="forms-question forms-question--group"
    :aria-describedby="describedBy"
  >
    <legend class="forms-question__legend">
      <span v-if="headed" :id="legendId" :lang="textLang">{{ heading }}</span>
      <FormsLabelText v-else :id="legendId" :text="name" :lang="nameLang" :optional="!required" />
    </legend>
    <p v-if="q.help && !headed" :id="hintId" class="forms-question__hint" :lang="textLang">
      {{ q.help }}
    </p>
    <p
      v-if="error"
      :id="errorId"
      class="forms-question__error"
      :lang="errorIsAuthors ? textLang : undefined"
    >
      {{ error }}
    </p>
    <!-- A page to read first, such as the rules a consent box refers to: before the answer, so
         it is read before ticking, and in a new tab, which its words say (Robin, #159; #310). -->
    <p v-if="safeLink" class="forms-question__link">
      <a :href="safeLink.href" target="_blank" rel="noopener noreferrer">
        <!-- One span, so the flex link keeps the space before "(opens in a new tab)". -->
        <i18n-t keypath="forms.fill.link_new_tab" tag="span" scope="global">
          <template #label>
            <span :lang="textLang">{{ safeLink.label }}</span>
          </template>
        </i18n-t>
      </a>
    </p>
    <!-- Each part has its own id and label (APP-09, #212), and the question's error and hint. -->
    <div v-if="q.type === 'datetime'" class="flex flex-wrap items-end gap-2">
      <div class="space-y-1">
        <span :id="`${uid}-date-label`" class="block text-sm text-muted">
          {{ t('forms.fill.date') }}
        </span>
        <FormsDateInput
          :id="`${uid}-date`"
          :name="name"
          :aria-labelledby="`${uid}-date-label`"
          :aria-invalid="error ? 'true' : 'false'"
          :aria-describedby="describedBy"
          :aria-required="ariaRequired"
          :ui="invalidUi"
          :model-value="datePart"
          @update:model-value="setDateTime($event, timePart)"
        />
      </div>
      <div class="space-y-1">
        <span :id="`${uid}-time-label`" class="block text-sm text-muted">
          {{ t('forms.fill.time') }}
        </span>
        <FormsTimeInput
          :id="`${uid}-time`"
          :aria-labelledby="`${uid}-time-label`"
          :aria-invalid="error ? 'true' : 'false'"
          :aria-describedby="describedBy"
          :aria-required="ariaRequired"
          :ui="invalidUi"
          :model-value="timePart"
          @update:model-value="setDateTime(datePart, $event)"
        />
      </div>
    </div>
    <!-- A date or a time on its own: the legend names the question, and the field's parts
         (day, month, year; hours, minutes) are named by Nuxt UI in the site's language. -->
    <FormsDateInput
      v-else-if="q.type === 'date'"
      :id="`${uid}-date`"
      :name="name"
      :aria-labelledby="legendId"
      :aria-invalid="error ? 'true' : 'false'"
      :aria-describedby="describedBy"
      :aria-required="ariaRequired"
      :ui="invalidUi"
      :model-value="text"
      @update:model-value="text = $event"
    />
    <FormsTimeInput
      v-else-if="q.type === 'time'"
      :id="`${uid}-time`"
      :aria-labelledby="legendId"
      :aria-invalid="error ? 'true' : 'false'"
      :aria-describedby="describedBy"
      :aria-required="ariaRequired"
      :ui="invalidUi"
      :model-value="text"
      @update:model-value="text = $event"
    />
    <div v-else-if="q.type === 'address'" class="space-y-2">
      <div v-for="part in ADDRESS" :key="part" class="space-y-1">
        <label :for="`${uid}-${part}`" class="block text-sm text-muted">
          {{ t(`forms.fill.address.${part}`) }}
        </label>
        <UInput
          :id="`${uid}-${part}`"
          :class="part === 'postcode' ? 'w-40' : 'w-full'"
          :aria-invalid="error ? 'true' : 'false'"
          :aria-describedby="describedBy"
          :aria-required="ADDRESS_NEEDED.includes(part) ? ariaRequired : undefined"
          :ui="invalidUi"
          :model-value="address[part] ?? ''"
          :autocomplete="AUTOCOMPLETE[part]"
          :autocapitalize="part === 'postcode' ? 'characters' : undefined"
          :spellcheck="part === 'postcode' ? 'false' : undefined"
          @update:model-value="setAddress(part, String($event))"
        />
      </div>
    </div>
    <URadioGroup
      v-else-if="q.type === 'choice.single'"
      :required="required"
      :aria-labelledby="legendId"
      :aria-describedby="describedBy"
      :aria-invalid="error ? 'true' : undefined"
      :ui="{ item: choiceUi }"
      :model-value="typeof model === 'string' ? model : undefined"
      :items="options"
      @update:model-value="model = $event as string"
    >
      <template #label="{ item }">
        <span :lang="optionLang(item)">{{ (item as { label: string }).label }}</span>
      </template>
    </URadioGroup>
    <UCheckboxGroup
      v-else-if="q.type === 'choice.multiple'"
      v-model="list"
      :aria-labelledby="legendId"
      :aria-describedby="describedBy"
      :aria-invalid="error ? 'true' : undefined"
      :ui="{ item: choiceUi }"
      :items="options"
    >
      <template #label="{ item }">
        <span :lang="optionLang(item)">{{ (item as { label: string }).label }}</span>
      </template>
    </UCheckboxGroup>
    <URadioGroup
      v-else-if="q.type === 'yesno'"
      :required="required"
      :aria-labelledby="legendId"
      :aria-describedby="describedBy"
      :aria-invalid="error ? 'true' : undefined"
      :ui="{ item: choiceUi }"
      :model-value="typeof model === 'boolean' ? String(model) : undefined"
      :items="[
        { value: 'true', label: t('forms.fill.yes') },
        { value: 'false', label: t('forms.fill.no') },
      ]"
      @update:model-value="model = $event === 'true'"
    />
    <!-- The tile holds only the box, its statement and any hint, as before the engine. The
         statement is in regular weight, as before the engine: it is a sentence to read, not a
         short answer like a radio tile's. -->
    <UCheckbox
      v-else-if="q.type === 'consent'"
      :model-value="model === true"
      :label="name"
      :description="q.help"
      :required="required"
      :aria-invalid="error ? 'true' : undefined"
      :ui="{ root: choiceUi, label: 'font-normal after:content-none' }"
      @update:model-value="model = $event === true ? true : undefined"
    >
      <template #label>
        <FormsLabelText :text="name" :lang="nameLang" :optional="!required" />
      </template>
      <template v-if="q.help" #description>
        <span :lang="textLang">{{ q.help }}</span>
      </template>
    </UCheckbox>
    <URadioGroup
      v-else
      :required="required"
      :aria-labelledby="legendId"
      :aria-describedby="describedBy"
      :aria-invalid="error ? 'true' : undefined"
      :ui="{ fieldset: 'flex-wrap gap-2', item: choiceUi }"
      orientation="horizontal"
      variant="card"
      :model-value="typeof model === 'number' ? String(model) : undefined"
      :items="stepItems"
      @update:model-value="model = Number($event)"
    >
      <template #description="{ item }">
        <span :lang="textLang">{{ (item as { description?: string }).description }}</span>
      </template>
    </URadioGroup>
    <div v-if="otherChosen" class="space-y-1">
      <!-- A label that stays, named with the question too, so two of these on a page differ. -->
      <label :id="`${uid}-other-label`" :for="`${uid}-other`" class="block text-sm font-medium">
        {{ t('forms.fill.other') }}
      </label>
      <span :id="`${uid}-other-name`" class="sr-only" :lang="nameLang">{{ name }}</span>
      <UInput
        :id="`${uid}-other`"
        class="w-full"
        :model-value="other ?? ''"
        :aria-labelledby="`${uid}-other-label ${uid}-other-name`"
        @update:model-value="emit('update:other', String($event))"
      />
      <p class="forms-question__count" role="status">{{ otherSpoken }}</p>
    </div>
  </fieldset>
  <!-- One control: its label, then the hint (the field's description, above the control), then
       the error, which `order-first` draws above the control too. Both are tied to the control,
       and every id they name is on the page (#248). -->
  <UFormField
    v-else
    class="forms-question"
    :ui="{
      container: 'flex flex-col',
      error: 'order-first mt-0 mb-2 text-(length:--text-small) font-bold',
    }"
    :label="q.type === 'consent' ? undefined : name"
    :description="q.type === 'consent' ? undefined : description"
    :error="error"
  >
    <template v-if="q.type !== 'consent'" #label>
      <FormsLabelText :text="name" :lang="nameLang" :optional="!required" />
    </template>
    <template v-if="q.type !== 'consent' && (q.help || limitText)" #description>
      <span v-if="q.help" class="block" :lang="textLang">{{ q.help }}</span>
      <span v-if="limitText" class="block">{{ limitText }}</span>
    </template>
    <template v-if="error" #error>
      <span :lang="errorIsAuthors ? textLang : undefined">{{ error }}</span>
    </template>
    <!-- A page to read first, such as the rules a consent box refers to: before the answer, so
         it is read before ticking, and in a new tab, which its words say (Robin, #159; #310). -->
    <p v-if="safeLink" class="forms-question__link">
      <a :href="safeLink.href" target="_blank" rel="noopener noreferrer">
        <!-- One span, so the flex link keeps the space before "(opens in a new tab)". -->
        <i18n-t keypath="forms.fill.link_new_tab" tag="span" scope="global">
          <template #label>
            <span :lang="textLang">{{ safeLink.label }}</span>
          </template>
        </i18n-t>
      </a>
    </p>
    <template v-if="q.type === 'text.short'">
      <!-- A name is spelt as it is, so no red underline; a full name starts each word with a capital. -->
      <UInput
        v-model="text"
        :autocomplete="q.autocomplete"
        :aria-required="ariaRequired"
        :spellcheck="q.autocomplete ? 'false' : undefined"
        :autocapitalize="q.autocomplete && NAMES.includes(q.autocomplete) ? 'words' : undefined"
        class="w-full"
        :ui="invalidUi"
      />
      <p class="forms-question__count" role="status">{{ spoken }}</p>
    </template>
    <template v-else-if="q.type === 'text.long'">
      <!-- Five lines and resizable, as before the engine (#323). -->
      <UTextarea
        v-model="text"
        :aria-required="ariaRequired"
        class="w-full"
        :rows="5"
        :ui="{ ...invalidUi, base: [invalidUi?.base, 'resize-y'] }"
      />
      <p class="forms-question__count" role="status">{{ spoken }}</p>
    </template>
    <UInput
      v-else-if="q.type === 'email'"
      v-model="text"
      :aria-required="ariaRequired"
      class="w-full"
      type="email"
      inputmode="email"
      autocomplete="email"
      spellcheck="false"
      autocapitalize="none"
      :ui="invalidUi"
    />
    <UInput
      v-else-if="q.type === 'phone'"
      v-model="text"
      :aria-required="ariaRequired"
      type="tel"
      inputmode="tel"
      autocomplete="tel"
      :ui="invalidUi"
    />
    <UInput
      v-else-if="q.type === 'url'"
      v-model="text"
      :aria-required="ariaRequired"
      type="url"
      inputmode="url"
      placeholder="https://"
      :ui="invalidUi"
    />
    <UInputNumber
      v-else-if="q.type === 'number'"
      v-model="number"
      class="w-40"
      :aria-required="ariaRequired"
      :ui="invalidUi"
    />
    <UInputNumber
      v-else-if="q.type === 'money'"
      v-model="pounds"
      :aria-required="ariaRequired"
      class="w-40"
      :step="0.01"
      :increment="false"
      :decrement="false"
      inputmode="decimal"
      :format-options="{ style: 'currency', currency: 'GBP' }"
      :ui="invalidUi"
    />
    <USelectMenu
      v-else-if="q.type === 'choice.dropdown' && q.multiple"
      v-model="list"
      :aria-required="ariaRequired"
      multiple
      class="w-full"
      :items="options"
      value-key="value"
      :placeholder="t('forms.fill.choose')"
      :ui="invalidUi"
    >
      <template #item-label="{ item }">
        <span :lang="optionLang(item)">{{ (item as { label: string }).label }}</span>
      </template>
    </USelectMenu>
    <USelectMenu
      v-else-if="q.type === 'choice.dropdown'"
      :aria-required="ariaRequired"
      class="w-full"
      :model-value="typeof model === 'string' ? model : undefined"
      :items="options"
      value-key="value"
      :placeholder="t('forms.fill.choose')"
      :ui="invalidUi"
      @update:model-value="model = $event as string"
    >
      <template #item-label="{ item }">
        <span :lang="optionLang(item)">{{ (item as { label: string }).label }}</span>
      </template>
    </USelectMenu>
    <div v-else-if="q.type === 'choice.ranking'">
      <!-- Named by the question, in its own language; the buttons' names are ours. The name is
           hidden, since the visible label already reads it (Robin, #181). -->
      <span :id="`${uid}-rank-name`" hidden :lang="nameLang">{{ name }}</span>
      <ol :aria-labelledby="`${uid}-rank-name`" class="space-y-1.5">
        <li
          v-for="(id, i) in ranking"
          :key="id"
          class="flex items-center gap-2 rounded-md border border-default px-2 py-1"
        >
          <span class="w-5 text-sm tabular-nums text-muted">{{ i + 1 }}</span>
          <span class="min-w-0 flex-1 text-sm" :lang="textLang">{{ labelOf(id) }}</span>
          <UButton
            :id="`${uid}-rank-${i}-up`"
            icon="i-lucide-arrow-up"
            size="sm"
            color="neutral"
            variant="ghost"
            :aria-label="t('forms.fill.rank_up', { name: labelOf(id) })"
            :disabled="i === 0"
            @click="rank(i, -1)"
          />
          <UButton
            :id="`${uid}-rank-${i}-down`"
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
      <p role="status" class="sr-only">{{ moved }}</p>
    </div>
    <UCheckbox
      v-else-if="q.type === 'consent'"
      :model-value="model === true"
      :label="name"
      :description="q.help"
      :required="required"
      :ui="{ root: choiceUi, label: 'font-normal after:content-none' }"
      @update:model-value="model = $event === true ? true : undefined"
    >
      <template #label>
        <FormsLabelText :text="name" :lang="nameLang" :optional="!required" />
      </template>
      <template #description>
        <span :lang="textLang">{{ q.help }}</span>
      </template>
    </UCheckbox>
    <p v-else class="rounded-md border border-dashed border-default px-3 py-2 text-sm text-muted">
      {{ t('forms.fill.not_here') }}
    </p>
    <div v-if="otherChosen" class="mt-2 space-y-1">
      <!-- A label that stays, named with the question too, so two of these on a page differ. -->
      <label :id="`${uid}-other-label`" :for="`${uid}-other`" class="block text-sm font-medium">
        {{ t('forms.fill.other') }}
      </label>
      <span :id="`${uid}-other-name`" class="sr-only" :lang="nameLang">{{ name }}</span>
      <UInput
        :id="`${uid}-other`"
        class="w-full"
        :model-value="other ?? ''"
        :aria-labelledby="`${uid}-other-label ${uid}-other-name`"
        @update:model-value="emit('update:other', String($event))"
      />
      <p class="forms-question__count" role="status">{{ otherSpoken }}</p>
    </div>
  </UFormField>
</template>
