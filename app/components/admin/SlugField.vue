<script setup lang="ts">
// A web address or short name made from the name typed above it (E4). Most people never need to
// change it, so it shows as a line ("Its page will be at /roles/treasurer") with a Change button;
// the field appears when that is pressed, or when the server refuses the address, so the problem
// is said beside the box that fixes it. Editing it stops it following the name (`touched`).
const slug = defineModel<string>({ required: true })
const editing = defineModel<boolean>('editing', { required: true })
const props = defineProps<{
  /** The input's id, so a refusal can move focus to it. */
  id: string
  label: string
  help: string
  /** The line shown while the field is hidden, with the address in it. */
  line: string
  /** What the Change button changes, for a screen reader: "Change the web address". */
  changeLabel: string
  error?: string
  maxlength: number
}>()
const emit = defineEmits<{ touched: [] }>()
const { t } = useI18n()

async function change() {
  editing.value = true
  await focusFirst(props.id)
}
</script>

<template>
  <div v-if="!editing" class="flex flex-wrap items-center gap-x-3 gap-y-1">
    <p :id="`${id}-line`" class="text-sm">{{ line }}</p>
    <UButton
      size="sm"
      variant="link"
      class="min-h-6 px-0"
      :label="t('admin.slug_field.change')"
      :aria-label="changeLabel"
      @click="change"
    />
  </div>
  <UFormField v-else :label="label" :help="help" :error="error" :name="id" required>
    <UInput
      :id="id"
      v-model.trim="slug"
      autocomplete="off"
      spellcheck="false"
      :maxlength="maxlength"
      class="w-full"
      @input="emit('touched')"
    />
  </UFormField>
</template>
