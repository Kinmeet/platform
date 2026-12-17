<script setup lang="ts">
// One row of the outline: the button that opens an item or calculation in the details panel, with
// an icon for what it is, its name on one line, and under it its type, whether it is required,
// its logic in words and how many errors it has. The buttons that move it up or down or take it
// away show on the chosen row only, so the outline stays quiet. The outline decides what each
// does; this only draws the row and says which was pressed. Ids are made from the outline's own
// prefix, so the outline can move focus to them after a change.
const props = withDefaults(
  defineProps<{
    /** The outline's id prefix; with `itemId`, the ids of the pick, up and down buttons. */
    prefix: string
    /** The item or calculation this row stands for. */
    itemId: string
    name: string
    /** What it is, such as its question type. */
    type?: string
    /** Its icon, from formsTypeIcon. */
    icon?: string
    /** Whether an answer is required, shown beside its type. */
    required?: boolean
    /** When it is shown, in words, for an item with logic. */
    logic?: string
    /** How many errors it has, shown as a badge when there are any. */
    count?: number
    current?: boolean
    /** The move and remove buttons are shown only while the form can be changed. */
    tools?: boolean
    canUp?: boolean
    canDown?: boolean
    canRemove?: boolean
  }>(),
  {
    type: undefined,
    icon: undefined,
    logic: undefined,
    count: 0,
    tools: true,
    canRemove: true,
  },
)
const emit = defineEmits<{ pick: []; up: []; down: []; remove: [] }>()
const { t } = useI18n()
const idOf = (part: string) => `${props.prefix}-${part}-${props.itemId}`
const problemLabel = (n: number) => t('forms.builder.problem_count', { count: n }, n)
</script>

<template>
  <button
    :id="idOf('pick')"
    type="button"
    class="forms-outline__pick"
    :data-pick="itemId"
    :aria-current="current ? 'true' : undefined"
    @click="emit('pick')"
  >
    <span v-if="icon" class="forms-outline__icon" aria-hidden="true">
      <UIcon :name="icon" />
    </span>
    <span class="forms-outline__words">
      <!-- The spaces keep the parts apart in the button's name, whatever the CSS. -->
      <span class="forms-outline__name">{{ name }}</span>{{ ' ' }}
      <span v-if="type !== undefined || logic || count" class="forms-outline__meta">
        <span v-if="type !== undefined" class="forms-outline__type">{{ type }}</span>
        <span v-if="required">{{ ' · ' }}{{ t('forms.builder.outline.required') }}</span>
        {{ ' ' }}
        <span v-if="logic" class="forms-outline__logic">
          <UIcon name="i-lucide-git-branch" aria-hidden="true" /><span
            class="forms-outline__logic-text"
            >{{ logic }}</span
          >
        </span>
        {{ ' ' }}
        <UBadge
          v-if="count"
          color="error"
          variant="subtle"
          size="sm"
          icon="i-lucide-circle-alert"
          :label="problemLabel(count)"
        />
      </span>
    </span>
  </button>
  <span v-if="tools && current" class="forms-outline__tools">
    <UButton
      :id="idOf('up')"
      icon="i-lucide-arrow-up"
      variant="ghost"
      size="sm"
      :disabled="!canUp"
      :aria-label="t('forms.builder.outline.move_up', { name })"
      @click="emit('up')"
    />
    <UButton
      :id="idOf('down')"
      icon="i-lucide-arrow-down"
      variant="ghost"
      size="sm"
      :disabled="!canDown"
      :aria-label="t('forms.builder.outline.move_down', { name })"
      @click="emit('down')"
    />
    <UButton
      icon="i-lucide-trash-2"
      variant="ghost"
      size="sm"
      color="error"
      :disabled="!canRemove"
      :aria-label="t('forms.builder.outline.remove', { name })"
      @click="emit('remove')"
    />
  </span>
</template>
