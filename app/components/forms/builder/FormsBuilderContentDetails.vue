<script setup lang="ts">
// A block of text between questions, and when it is shown. Stored as text and shown as text,
// never as HTML.
import type { Content } from '#shared/forms/engine'

const props = defineProps<{ content: Content }>()
const { t, edit, before, sentence, setVisible } = useDetailsEdit(() => props.content.id)
const editContent = (fn: (c: Content) => void, field?: string) => edit<Content>(fn, field)
</script>

<template>
  <h2 id="forms-details-heading">{{ t('forms.builder.details.text_block') }}</h2>
  <UFormField :label="t('forms.builder.details.text')" :help="t('forms.builder.details.text_help')">
    <UTextarea
      :model-value="content.text"
      autoresize
      class="w-full"
      @update:model-value="editContent((c) => (c.text = String($event)), 'text')"
    />
  </UFormField>
  <UFormField :label="t('forms.builder.logic.shown_when')" :help="sentence(content.visibleWhen)">
    <FormsBuilderCondition
      :model-value="content.visibleWhen"
      :questions="before"
      @update:model-value="setVisible"
    />
  </UFormField>
</template>
