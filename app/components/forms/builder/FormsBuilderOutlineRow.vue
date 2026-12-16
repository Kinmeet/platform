<script setup lang="ts">
// One row of the outline: the button that opens a page, item or calculation in the details panel,
// with how many errors it has, and the buttons that move it up or down or take it away. The outline
// decides what each does; this only draws the row and says which was pressed. Ids are made from
// the outline's own prefix, so the outline can move focus to them after a change.
const props = withDefaults(
  defineProps<{
    /** The outline's id prefix; with `itemId`, the ids of the pick, up and down buttons. */
    prefix: string
    /** The page, item or calculation this row stands for. */
    itemId: string
    name: string
    /** What it is, such as its question type. A page shows its name alone. */
    type?: string
    /** How many errors it has, shown as a badge when there are any. */
    count?: number
    current?: boolean
    /** A page's row: its pick button is styled as a page heading. */
    page?: boolean
    /** The move and remove buttons are shown only while the form can be changed. */
    tools?: boolean
    canUp?: boolean
    canDown?: boolean
    canRemove?: boolean
  }>(),
  { type: undefined, count: 0, tools: true, canRemove: true },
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
    :class="{ 'forms-outline__pick--page': page }"
    :aria-current="current ? 'true' : undefined"
    @click="emit('pick')"
  >
    <!-- The space keeps the name apart from the badge in the button's name, whatever the CSS. -->
    <template v-if="page">{{ name }}{{ ' ' }}</template>
    <template v-else>
      <span class="forms-outline__name">{{ name }}</span>
      <span v-if="type !== undefined" class="forms-outline__type">{{ type }}</span>
    </template>
    <UBadge
      v-if="count"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :label="problemLabel(count)"
    />
  </button>
  <span v-if="tools" class="forms-outline__tools">
    <UButton
      :id="idOf('up')"
      icon="i-lucide-arrow-up"
      variant="ghost"
      size="xs"
      :disabled="!canUp"
      :aria-label="t('forms.builder.outline.move_up', { name })"
      @click="emit('up')"
    />
    <UButton
      :id="idOf('down')"
      icon="i-lucide-arrow-down"
      variant="ghost"
      size="xs"
      :disabled="!canDown"
      :aria-label="t('forms.builder.outline.move_down', { name })"
      @click="emit('down')"
    />
    <UButton
      icon="i-lucide-trash-2"
      variant="ghost"
      size="xs"
      color="error"
      :disabled="!canRemove"
      :aria-label="t('forms.builder.outline.remove', { name })"
      @click="emit('remove')"
    />
  </span>
</template>
