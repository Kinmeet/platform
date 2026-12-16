<script setup lang="ts">
// A value with a Copy button beside it: the client ID, the issuer, a new secret. Says "Copied"
// for a moment in a live region, so it is heard as well as seen.
const props = defineProps<{ value: string; what: string }>()
const { t } = useI18n()
const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  try {
    await navigator.clipboard.writeText(props.value)
  } catch {
    // No clipboard (an insecure page or a refused permission): the value is still there to select.
    return
  }
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = false), 2000)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div class="flex items-center gap-2">
    <code class="min-w-0 flex-1 break-all rounded-md bg-elevated px-2 py-1.5 text-sm">{{
      value
    }}</code>
    <UButton
      color="neutral"
      variant="outline"
      size="sm"
      :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
      :label="copied ? t('admin.apps.copied') : t('admin.apps.copy')"
      :aria-label="t('admin.apps.copy_label', { what })"
      @click="copy"
    />
    <span class="sr-only" role="status">{{ copied ? t('admin.apps.copied') : '' }}</span>
  </div>
</template>
