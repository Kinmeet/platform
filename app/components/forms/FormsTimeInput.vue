<script setup lang="ts">
// A time typed as hours and minutes on the 24-hour clock, as the site writes times (14:30),
// whatever the device's own region (B27, the founder, 18 December 2026). It never uses the
// browser's own time picker. What goes in and comes out is the same "14:30" the engine and the
// server have always used, or '' while the time is incomplete. Attributes such as
// `aria-labelledby`, `aria-describedby` and `ui` land on the field's group; `aria-describedby`,
// `aria-invalid` and `aria-required` reach each part too (useSegmentAria).
import { parseTime, type Time } from '@internationalized/date'
import type { SegmentedField } from '~/composables/useSegmentAria'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  /** The id of the field's group, for a summary link or a label. */
  id?: string
  /** Said on each part, never on the group: ARIA does not allow `aria-required` on a group. */
  ariaRequired?: boolean | 'true' | 'false'
}>()
const model = defineModel<string>({ default: '' })
// The site's language, whatever the device's.
const { locale } = useI18n()

const value = computed<Time | undefined>(() => {
  if (!/^\d{2}:\d{2}$/.test(model.value)) return undefined
  try {
    return parseTime(model.value)
  } catch {
    return undefined
  }
})
// UInputTime exposes its parts as `inputsRef`, as UInputDate does (see FormsDateInput).
const field = useTemplateRef<SegmentedField>('field')
useSegmentAria(field, () => props.ariaRequired)

const set = (next: Time | null | undefined) => {
  model.value = next ? next.toString().slice(0, 5) : ''
}
</script>

<template>
  <UInputTime
    :id="id"
    ref="field"
    v-bind="$attrs"
    class="w-fit"
    :model-value="value"
    :locale="locale"
    :hour-cycle="24"
    @update:model-value="set($event as Time | null | undefined)"
  />
</template>
