<script setup lang="ts">
// One stage on the responses board (#387): a drop target for the stages a dragged card can move
// to, and its cards, newest first.
import { useDroppable } from '@dnd-kit/vue'
import type { BoardColumn } from './FormsResponsesBoard.vue'

const props = defineProps<{
  column: BoardColumn
  /** A card is being dragged that can move here. */
  takes: boolean
  /** A card is being dragged that can't move here. */
  faded: boolean
  current: string | null
  at: (seconds: number) => string
  day: (seconds: number) => string
}>()
const emit = defineEmits<{ open: [id: string] }>()
const { t } = useI18n()

const element = useTemplateRef<HTMLElement>('column')
const { isDropTarget } = useDroppable({ id: () => props.column.key, element })
const headingId = useId()
</script>

<template>
  <section
    ref="column"
    class="forms-board__column"
    :class="{
      'forms-board__column--takes': takes,
      'forms-board__column--over': takes && isDropTarget,
      'forms-board__column--faded': faded,
    }"
    :data-stage="column.key"
    :aria-labelledby="headingId"
  >
    <h2 :id="headingId" class="forms-board__name">
      <span>{{ column.name }}</span>
      <span class="forms-board__count">
        <span class="sr-only">{{ t('forms.responses.board.count', { n: column.count }) }}</span>
        <span aria-hidden="true">{{ column.count }}</span>
      </span>
    </h2>
    <ol v-if="column.cards.length" class="forms-board__cards">
      <FormsResponsesBoardCard
        v-for="card in column.cards"
        :key="card.id"
        :card="card"
        :current="current === card.id"
        :at="at"
        :day="day"
        @open="emit('open', card.id)"
      />
    </ol>
    <p v-else class="forms-board__empty">{{ t('forms.responses.board.empty') }}</p>
  </section>
</template>
