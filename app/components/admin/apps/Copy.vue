<script setup lang="ts">
// A value with a Copy button beside it: the client ID, the issuer, a new secret. The button is the
// admin's one copy button (D14), which says "Copied" for a moment, or how to copy it by hand.
defineProps<{ value: string; what: string }>()
const { t } = useI18n()
</script>

<template>
  <div class="flex items-center gap-2">
    <code class="min-w-0 flex-1 break-all rounded-md bg-elevated px-2 py-1.5 text-sm">{{
      value
    }}</code>
    <AdminCopyButton
      :value="value"
      :label="t('admin.apps.copy')"
      :aria-label="t('admin.apps.copy_label', { what })"
    />
  </div>
</template>
