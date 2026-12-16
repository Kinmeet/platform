<script setup lang="ts">
// The responses as a board (#387): one column per stage, a card per response. A card is dragged
// to another stage to move it on, with dnd-kit; only the stages its response can move to take it,
// and the page decides what a drop does. Opening a card is the other way to the same moves, by
// keyboard too, so nothing here needs a pointer.
import { DragDropProvider } from '@dnd-kit/vue'
import { Accessibility, Feedback, StyleInjector } from '@dnd-kit/dom'
import type { DragDropProviderProps, DragEndEvent, DragStartEvent } from '@dnd-kit/vue'

export interface BoardCard {
  id: string
  number: number
  receivedAt: number
  deleteAfter: number
  stage: string
}
export interface BoardColumn {
  key: string
  name: string
  count: number
  cards: BoardCard[]
}

const props = defineProps<{
  columns: BoardColumn[]
  /** The stages a response at `from` can be dragged to. */
  targets: (from: string) => string[]
  /** The response open in the reader, if any, so its card can show it. */
  current: string | null
  at: (seconds: number) => string
  day: (seconds: number) => string
}>()
const emit = defineEmits<{
  open: [id: string]
  /** A card was dropped on a stage it can move to. */
  drop: [id: string, stage: string]
}>()
const { t } = useI18n()

// dnd-kit adds one small style sheet while dragging; the page's nonce lets the policy allow it
// (ADR-0020). Its accessibility plugin is left out: it would mark every card as a toggle button
// and announce raw ids in English, and the cards are plain buttons whose drag has a keyboard
// alternative (Robin, #403). Under reduced motion, a dropped card doesn't animate into place.
const nonce = import.meta.client
  ? ((document.querySelector('script[nonce]') as HTMLScriptElement | null)?.nonce ?? '')
  : ''
const still = import.meta.client && window.matchMedia('(prefers-reduced-motion: reduce)').matches
type Plugins = Exclude<NonNullable<DragDropProviderProps['plugins']>, (...args: never[]) => unknown>
const plugins = (defaults: Plugins): Plugins => [
  ...defaults
    .filter((plugin) => plugin !== Accessibility)
    .map((plugin) =>
      still && plugin === Feedback ? Feedback.configure({ dropAnimation: null }) : plugin,
    ),
  StyleInjector.configure({ nonce }),
]

const dragging = ref<BoardCard | null>(null)
const open = computed(() =>
  dragging.value ? new Set(props.targets(dragging.value.stage)) : new Set<string>(),
)

function started(event: DragStartEvent) {
  const id = event.operation.source?.id
  dragging.value = props.columns.flatMap((c) => c.cards).find((c) => c.id === id) ?? null
}
function ended(event: DragEndEvent) {
  const card = dragging.value
  dragging.value = null
  const stage = event.operation.target?.id
  if (event.canceled || !card || typeof stage !== 'string' || stage === card.stage) return
  if (props.targets(card.stage).includes(stage)) emit('drop', card.id, stage)
}
</script>

<template>
  <div class="forms-board">
    <p id="forms-board-help" class="forms-board__help">{{ t('forms.responses.board.help') }}</p>
    <DragDropProvider :plugins="plugins" @drag-start="started" @drag-end="ended">
      <div class="forms-board__columns">
        <FormsResponsesBoardColumn
          v-for="column in columns"
          :key="column.key"
          :column="column"
          :takes="!!dragging && open.has(column.key)"
          :faded="!!dragging && column.key !== dragging.stage && !open.has(column.key)"
          :current="current"
          :at="at"
          :day="day"
          @open="emit('open', $event)"
        />
      </div>
    </DragDropProvider>
  </div>
</template>
