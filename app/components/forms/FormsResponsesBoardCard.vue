<script setup lang="ts">
// A response on the board (#387). The card is a button that opens the response, and it can be
// dragged by pointer to another stage. Dragging is never the only way: the response's own next
// step does the same move, by keyboard too (WCAG 2.5.7).
import { PointerSensor, useDraggable } from '@dnd-kit/vue'
import type { BoardCard } from './FormsResponsesBoard.vue'

const props = defineProps<{
  card: BoardCard
  current: boolean
  at: (seconds: number) => string
  day: (seconds: number) => string
}>()
const emit = defineEmits<{ open: [] }>()
const { t } = useI18n()

const element = useTemplateRef<HTMLElement>('card')
const { isDragSource } = useDraggable({
  id: () => props.card.id,
  element,
  sensors: [PointerSensor],
})
</script>

<template>
  <li>
    <button
      ref="card"
      type="button"
      class="forms-board__card"
      :data-response="card.id"
      :class="{ 'forms-board__card--dragging': isDragSource }"
      :aria-current="current ? 'true' : undefined"
      aria-describedby="forms-board-help"
      @click="emit('open')"
    >
      <span class="forms-board__card-top">
        <span class="forms-board__card-number">
          {{ t('forms.responses.number_long', { n: card.number }) }}
        </span>
        <span class="forms-board__card-when">{{ at(card.receivedAt) }}</span>
      </span>
      <span class="forms-board__card-foot">
        {{ t('forms.responses.deleted_on', { day: day(card.deleteAfter) }) }}
      </span>
    </button>
  </li>
</template>
