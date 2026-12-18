<script setup lang="ts">
// A date typed as day, month and year in the site's language (en-GB: 25 / 10 / 2026), whatever the
// device's own region, with a calendar beside it for anyone who would rather pick (B27, the
// founder, 18 December 2026). It never uses the browser's own date picker. What goes in and comes
// out is the same calendar date the engine and the server have always used ("2026-10-25"), or ''
// while the date is incomplete, so nothing about how answers are stored or checked changes.
// Attributes such as `aria-labelledby`, `aria-describedby` and `ui` land on the field's group;
// `aria-describedby`, `aria-invalid` and `aria-required` reach each part too (useSegmentAria).
import { parseDate, type CalendarDate, type DateValue } from '@internationalized/date'
import type { SegmentedField } from '~/composables/useSegmentAria'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  /** The id of the field's group, for a summary link or a label. */
  id?: string
  /** The question's name, so the calendar button says which date it sets. */
  name?: string
  size?: 'sm' | 'md'
  /** Said on each part, never on the group: ARIA does not allow `aria-required` on a group. */
  ariaRequired?: boolean | 'true' | 'false'
}>()
const model = defineModel<string>({ default: '' })
// The site's language sets the order of the parts (day first in en-GB), whatever the device's.
const { t, locale } = useI18n()

/** The answer as Nuxt UI wants it, or nothing for an empty or unreadable one. */
const value = computed<CalendarDate | undefined>(() => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(model.value)) return undefined
  try {
    return parseDate(model.value)
  } catch {
    return undefined
  }
})
const set = (next: DateValue | null | undefined) => {
  model.value = next ? next.toString().slice(0, 10) : ''
}

const open = ref(false)
function pick(next: unknown) {
  set(next as DateValue | undefined)
  open.value = false
}
// `inputsRef` is the list of the field's parts that UInputDate exposes (Nuxt UI 4.13). It is not
// in Nuxt UI's documented API, so an upgrade may rename it: the unit tests for the parts' error
// and hint, and the end-to-end test that opens the calendar, fail if it goes.
const field = useTemplateRef<SegmentedField>('field')
useSegmentAria(field, () => props.ariaRequired)
// The calendar opens under the year, the last part of the date.
const reference = computed(() => {
  const el = field.value?.inputsRef.at(-1)?.$el
  return el instanceof HTMLElement ? el : undefined
})
</script>

<template>
  <UInputDate
    :id="id"
    ref="field"
    v-bind="$attrs"
    class="w-fit"
    :model-value="value"
    :locale="locale"
    :size="size"
    @update:model-value="set($event as DateValue | null | undefined)"
  >
    <template #trailing>
      <UPopover v-model:open="open" :reference="reference">
        <UButton
          color="neutral"
          variant="link"
          size="sm"
          icon="i-lucide-calendar"
          class="min-h-6 min-w-6 justify-center px-0"
          :aria-label="name ? t('forms.date.calendar_for', { name }) : t('forms.date.calendar')"
        />
        <template #content>
          <!-- Its icons are named here, so the build bundles them (no icon is fetched). -->
          <UCalendar
            :model-value="value"
            class="p-2"
            prev-year-icon="i-lucide-chevrons-left"
            prev-month-icon="i-lucide-chevron-left"
            next-month-icon="i-lucide-chevron-right"
            next-year-icon="i-lucide-chevrons-right"
            @update:model-value="pick"
          />
        </template>
      </UPopover>
    </template>
  </UInputDate>
</template>
