<script setup lang="ts">
import { promisePage, type PromiseSection } from '#shared/pages/promise'
import type { MessageFunction, VueMessageType } from 'vue-i18n'

// Compiled copy, read back with rt(): a paragraph or a list (PromiseBlock).
type Compiled = string | MessageFunction<VueMessageType>
type PromiseBlockMessage = { text: Compiled } | { items: Compiled[] }

// The all-ages promise (#77): a plain-English summary of SG-01, SG-05 and
// SG-06. Built ahead of its copy, so it's a 404 until the page is published
// with every key in `promise` filled in.
const { t, tm, rt } = useI18n()

/** A section's paragraphs and lists, in order. */
function blocks(id: PromiseSection) {
  return tm(`promise.sections.${id}.blocks`) as unknown as PromiseBlockMessage[]
}

// A 404 until published, except to a signed-in admin, who sees it marked as a draft once its
// copy is written (an empty title and headings would be no use to read).
const draftPreview = useDraftPreview(promisePage.published, promisePage.path, {
  written: Boolean(t('promise.title')),
})

useHead({
  title: () => t('promise.page_title'),
  meta: [{ name: 'description', content: () => t('promise.lede') }],
})
</script>

<template>
  <div class="promise-page">
    <DraftNotice v-if="draftPreview" />
    <div class="promise-intro">
      <h1>{{ t('promise.title') }}</h1>
      <p class="lede">{{ t('promise.lede') }}</p>
    </div>
    <div class="promise-sections">
      <section
        v-for="id in promisePage.sections"
        :key="id"
        class="patch"
        :aria-labelledby="`promise-${id}`"
      >
        <h2 :id="`promise-${id}`">{{ t(`promise.sections.${id}.heading`) }}</h2>
        <template v-for="(block, index) in blocks(id)" :key="index">
          <p v-if="'text' in block">{{ rt(block.text) }}</p>
          <ul v-else>
            <li v-for="(item, itemIndex) in block.items" :key="itemIndex">{{ rt(item) }}</li>
          </ul>
        </template>
      </section>
    </div>
  </div>
</template>
