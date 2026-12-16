<script setup lang="ts">
// A repeating group: its label and help, how few and how many entries it takes, and when it is
// shown. Its questions are chosen in the outline.
import { keyFrom } from '#shared/forms/builder/edit'
import type { Group } from '#shared/forms/engine'

const props = defineProps<{
  group: Group
  /** Whether the form has ever been published: from then on the group's export key stays put. */
  published?: boolean
}>()
const { def, t, edit, before, sentence, setVisible, setOptional } = useDetailsEdit(
  () => props.group.id,
)

const editGroup = (fn: (g: Group) => void, field?: string) => edit<Group>(fn, field)
function setGroupLabel(value: string) {
  editGroup((g) => {
    g.label = value
    // As for questions, the export name stays put once the form has been published.
    if (!props.published) g.key = keyFrom(def.value, value || 'group', g.id)
  }, 'label')
}
/** An empty box takes the limit away; the least is never below none. */
function setLimit(which: 'min' | 'max', value: number | null | undefined) {
  editGroup((g) => {
    if (value === null || value === undefined || Number.isNaN(value))
      Reflect.deleteProperty(g, which)
    else g[which] = Math.max(0, Math.round(value))
  }, which)
}
</script>

<template>
  <h2 id="forms-details-heading">{{ t('forms.builder.kinds.group') }}</h2>
  <p class="forms-settings__note">{{ t('forms.builder.group.help') }}</p>
  <UFormField :label="t('forms.builder.group.label')" required>
    <UInput
      :model-value="group.label"
      class="w-full"
      @update:model-value="setGroupLabel(String($event))"
    />
  </UFormField>
  <UFormField :label="t('forms.builder.details.help')" :help="t('forms.builder.details.help_help')">
    <UTextarea
      :model-value="group.help ?? ''"
      autoresize
      class="w-full"
      @update:model-value="editGroup((g) => setOptional(g, 'help', String($event)), 'help')"
    />
  </UFormField>
  <div class="forms-details__pair">
    <UFormField :label="t('forms.builder.group.min')" :help="t('forms.builder.group.min_help')">
      <UInputNumber
        :model-value="group.min"
        :min="0"
        class="w-32"
        @update:model-value="setLimit('min', $event)"
      />
    </UFormField>
    <UFormField :label="t('forms.builder.group.max')" :help="t('forms.builder.group.max_help')">
      <UInputNumber
        :model-value="group.max"
        :min="1"
        class="w-32"
        @update:model-value="setLimit('max', $event)"
      />
    </UFormField>
  </div>
  <UFormField :label="t('forms.builder.logic.shown_when')" :help="sentence(group.visibleWhen)">
    <FormsBuilderCondition
      :model-value="group.visibleWhen"
      :questions="before"
      @update:model-value="setVisible"
    />
  </UFormField>
  <p class="forms-details__key">
    {{ t('forms.builder.details.key', { key: group.key }) }}
  </p>
</template>
