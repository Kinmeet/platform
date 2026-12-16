<script setup lang="ts">
// The form's own words: its title, introduction, submit button and confirmation. Each is stored
// as text and shown as text, never as HTML; an empty box takes the word away.
import type { Definition } from '#shared/forms/engine'

const { draft, def, t, setOptional } = useDetailsEdit('form')

function setPresentation(
  key: 'title' | 'introduction' | 'submitLabel' | 'confirmation',
  value: string,
) {
  const next: Definition = { ...def.value, presentation: { ...def.value.presentation } }
  setOptional(next.presentation!, key, value)
  draft.apply({ definition: next }, `form:${key}`)
}
</script>

<template>
  <h2 id="forms-details-heading">{{ t('forms.builder.details.form') }}</h2>
  <UFormField
    :label="t('forms.builder.details.title')"
    :help="t('forms.builder.details.title_help')"
  >
    <UInput
      :model-value="def.presentation?.title ?? ''"
      class="w-full"
      @update:model-value="setPresentation('title', String($event))"
    />
  </UFormField>
  <UFormField :label="t('forms.builder.details.introduction')">
    <UTextarea
      :model-value="def.presentation?.introduction ?? ''"
      autoresize
      class="w-full"
      @update:model-value="setPresentation('introduction', String($event))"
    />
  </UFormField>
  <UFormField
    :label="t('forms.builder.details.submit_label')"
    :help="t('forms.builder.details.submit_label_help')"
  >
    <UInput
      :model-value="def.presentation?.submitLabel ?? ''"
      class="w-full"
      @update:model-value="setPresentation('submitLabel', String($event))"
    />
  </UFormField>
  <UFormField
    :label="t('forms.builder.details.confirmation')"
    :help="t('forms.builder.details.confirmation_help')"
  >
    <UTextarea
      :model-value="def.presentation?.confirmation ?? ''"
      autoresize
      class="w-full"
      @update:model-value="setPresentation('confirmation', String($event))"
    />
  </UFormField>
</template>
