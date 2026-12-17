<script setup lang="ts">
// Asks before a public form's unsent answers are lost (APP-17, #216, #373): leaving the page or
// switching the form's language. A dialog in the site's look and words, in place of the
// browser's own confirm box. Closing it any other way (Escape, or a click outside it) means stay.
// An admin editor's unsaved changes (D3) ask the same way, in the admin's words.
const props = defineProps<{ kind: 'leave' | 'language' | 'unsaved' }>()
const emit = defineEmits<{ close: [leave: boolean] }>()
const { t } = useI18n()
const base = computed(() =>
  props.kind === 'unsaved' ? 'admin.leave_confirm' : `forms.fill.${props.kind}_confirm`,
)
</script>

<template>
  <UModal
    :title="t(`${base}.title`)"
    :description="t(`${base}.body`)"
    :close="false"
    :ui="{
      content:
        'border-3 border-(--colour-outline) rounded-(--radius-patch) bg-(--colour-elevated) shadow-(--shadow-patch) divide-y-0 ring-0',
      header: 'pt-6 px-6 sm:px-6',
      title: 'text-(length:--text-card) text-(--colour-heading)',
      description: 'mt-2 text-(length:--text-body) text-(--colour-text)',
      footer: 'flex flex-col gap-3 px-6 pb-6 sm:flex-row sm:justify-end',
    }"
    @update:open="(open: boolean) => !open && emit('close', false)"
  >
    <template #footer>
      <!-- Staying is the safe choice, so it is the main button and, with no close button above it,
           the first to take the focus. Escape stays too. -->
      <UButton
        class="w-full justify-center sm:w-auto"
        :label="
          t(kind === 'unsaved' ? 'admin.leave_confirm.stay' : 'forms.fill.leave_confirm.stay')
        "
        @click="emit('close', false)"
      />
      <UButton
        class="w-full justify-center sm:w-auto"
        color="neutral"
        variant="outline"
        :label="t(`${base}.leave`)"
        @click="emit('close', true)"
      />
    </template>
  </UModal>
</template>
