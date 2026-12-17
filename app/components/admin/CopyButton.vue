<script setup lang="ts">
// The one copy button for the admin screens (D14): copies a value, then says "Copied" on the
// button, with a tick, for two seconds. Both are said in a live region too, so they are heard as
// well as seen. If the browser won't copy (an insecure page or a refused permission), it says so
// and how to get the value another way, since it is still on screen to select.
const props = defineProps<{
  value: string
  /** The button's words, such as "Copy" or "Copy the link". */
  label: string
  /** A fuller name for a screen reader where the button sits beside several others. */
  ariaLabel?: string
}>()
const { t } = useI18n()
const state = ref<'copied' | 'failed' | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  clearTimeout(timer)
  try {
    await navigator.clipboard.writeText(props.value)
    state.value = 'copied'
    timer = setTimeout(() => (state.value = null), 2000)
  } catch {
    state.value = 'failed'
  }
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <span class="inline-flex flex-col items-start gap-1">
    <UButton
      color="neutral"
      variant="outline"
      size="sm"
      :icon="state === 'copied' ? 'i-lucide-check' : 'i-lucide-copy'"
      :label="state === 'copied' ? t('admin.copy.copied') : props.label"
      :aria-label="state === 'copied' ? undefined : props.ariaLabel"
      @click="copy"
    />
    <span role="status" :class="state === 'failed' ? 'text-sm' : 'sr-only'">
      <template v-if="state === 'copied'">{{ t('admin.copy.copied_said') }}</template>
      <template v-else-if="state === 'failed'">{{ t('admin.copy.failed') }}</template>
    </span>
  </span>
</template>
