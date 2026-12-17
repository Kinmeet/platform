<script setup lang="ts">
// Where someone is in a form of several pages, as the role applications showed it before the
// engine (#15, #308): on a phone, "Step 1 of 3: A few checks first" with a bar; from 56rem, a
// numbered list with each step's state in words, not only colour, and the current one marked
// for screen readers. Only one of the two is ever displayed, so the progress is heard once.
const props = defineProps<{
  /** The pages on the person's route, in order. */
  titles: readonly string[]
  /** The current page, counted from 0. */
  at: number
  /** The language of the page titles, where they are the author's. */
  textLang?: string
  /** The step whose title is ours, not the author's: "Check and send" (#310). */
  ours?: number
  /**
   * Steps the person has already gone on from, so going Back doesn't show later ones they filled
   * in as not started. Steps before the current one are always done.
   */
  done?: readonly number[]
}>()
const { t } = useI18n()
const langOf = (index: number) => (index === props.ours ? undefined : props.textLang)
const state = (index: number) =>
  index === props.at ? 'current' : index < props.at || props.done?.includes(index) ? 'done' : 'todo'
</script>

<template>
  <div class="forms-steps">
    <div class="forms-steps__progress">
      <i18n-t keypath="apply.progress" tag="p" scope="global" class="forms-steps__label">
        <template #step>{{ at + 1 }}</template>
        <template #count>{{ titles.length }}</template>
        <template #title>
          <span :lang="langOf(at)">{{ titles[at] }}</span>
        </template>
      </i18n-t>
      <div class="forms-steps__bar" aria-hidden="true">
        <span
          v-for="(_, index) in titles"
          :key="index"
          :class="['forms-steps__segment', `forms-steps__segment--${state(index)}`]"
        />
      </div>
    </div>
    <!-- A labelled list rather than a nav: the steps aren't links (Robin, #81). -->
    <ol class="forms-steps__list" :aria-label="t('apply.steps_label')">
      <li
        v-for="(title, index) in titles"
        :key="index"
        :class="['forms-steps__item', `forms-steps__item--${state(index)}`]"
        :aria-current="index === at ? 'step' : undefined"
      >
        <span class="forms-steps__number" aria-hidden="true">{{ index + 1 }}</span>
        <span class="forms-steps__text">
          <span class="forms-steps__title" :lang="langOf(index)">{{ title }}</span>
          <span class="forms-steps__status">{{ t(`apply.step_status.${state(index)}`) }}</span>
        </span>
      </li>
    </ol>
  </div>
</template>
