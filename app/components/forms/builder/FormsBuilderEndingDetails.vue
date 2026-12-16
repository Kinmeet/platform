<script setup lang="ts">
// An ending a route can lead to: its title and message, and whether reaching it sends the answers.
// Endings sit beside the pages, not on one, so they are edited here rather than through `change`.
import type { Ending } from '#shared/forms/engine'

const props = defineProps<{ ending: Ending }>()
const { draft, def, t, setOptional } = useDetailsEdit(() => props.ending.id)

function editEnding(fn: (e: Ending) => void, field?: string) {
  const next = structuredClone(toRaw(def.value))
  const target = next.endings?.find((e) => e.id === props.ending.id)
  if (!target) return
  fn(target)
  draft.apply({ definition: next }, field ? `${props.ending.id}:${field}` : undefined)
}
</script>

<template>
  <h2 id="forms-details-heading">{{ t('forms.builder.endings.one') }}</h2>
  <p class="forms-settings__note">{{ t('forms.builder.endings.help') }}</p>
  <UFormField :label="t('forms.builder.endings.title')" required>
    <UInput
      :model-value="ending.title"
      class="w-full"
      @update:model-value="editEnding((e) => (e.title = String($event)), 'title')"
    />
  </UFormField>
  <UFormField :label="t('forms.builder.endings.message')">
    <UTextarea
      :model-value="ending.message ?? ''"
      autoresize
      class="w-full"
      @update:model-value="editEnding((e) => setOptional(e, 'message', String($event)), 'message')"
    />
  </UFormField>
  <UCheckbox
    :model-value="ending.submits"
    :label="t('forms.builder.endings.submits')"
    :description="t('forms.builder.endings.submits_help')"
    @update:model-value="editEnding((e) => (e.submits = $event === true))"
  />
</template>
