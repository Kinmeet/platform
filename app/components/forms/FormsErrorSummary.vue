<script setup lang="ts">
// The box at the top of a page that failed its checks, as on the site's forms before the engine
// (#15, #308): "There are 3 things to fix", then one link a problem, in page order, reading
// "Question: what to do". The form focuses it once it appears, and each link takes focus to the
// control itself. Focused, so not also an alert, which many screen readers would read twice
// (APP-14, #211).
export interface SummaryItem {
  path: string
  /** The entry of a repeating group the answer is in, counted from 1. */
  entry?: number
  question: string
  /** The language of the question's words, where they are the author's. */
  questionLang?: string
  message: string
  messageLang?: string
}

defineProps<{ items: SummaryItem[] }>()
const emit = defineEmits<{ go: [path: string] }>()
const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')
const titleId = useId()
defineExpose({ focus: () => root.value?.focus() })
</script>

<template>
  <div
    ref="root"
    tabindex="-1"
    data-testid="error-summary"
    class="forms-error-summary"
    :aria-labelledby="titleId"
  >
    <h2 :id="titleId">{{ t('forms.fill.fix_heading', { count: items.length }, items.length) }}</h2>
    <ul>
      <li v-for="item in items" :key="item.path">
        <a :href="`#answer-${item.path}`" @click.prevent="emit('go', item.path)">
          <i18n-t
            :keypath="item.entry ? 'forms.fill.fix_item_entry' : 'forms.fill.fix_item'"
            tag="span"
            scope="global"
          >
            <template #n>{{ item.entry }}</template>
            <template #question>
              <span :lang="item.questionLang">{{ item.question }}</span>
            </template>
            <template #message>
              <span :lang="item.messageLang">{{ item.message }}</span>
            </template>
          </i18n-t>
        </a>
      </li>
    </ul>
  </div>
</template>
