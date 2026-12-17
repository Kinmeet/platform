<script setup lang="ts">
import { aboutPage } from '#shared/pages/about'

// About Kinmeet (plan 6.3, #304): what Kinmeet is and how it is run, from the founding decisions
// F1 to F7, with no names. Its words are proposed for the founder's M1 review, so it's a 404 until
// the page is published. Each paragraph is one key, in the order `aboutPage.sections` lists.
const { t } = useI18n()

// A 404 until published, except to a signed-in admin, who sees it marked as a draft.
const draftPreview = useDraftPreview(aboutPage.published, aboutPage.path)

useHead({
  title: () => t('about.page_title'),
  meta: [{ name: 'description', content: () => t('about.lede') }],
})
</script>

<template>
  <div class="about-page">
    <DraftNotice v-if="draftPreview" />
    <!-- The privacy notice's layout: an intro, then one patch per section. -->
    <div class="privacy-intro">
      <h1>{{ t('about.title') }}</h1>
      <p class="lede">{{ t('about.lede') }}</p>
    </div>
    <div class="privacy-sections">
      <section v-for="section in aboutPage.sections" :key="section.id" class="patch">
        <h2 :id="`about-${section.id}`">{{ t(`about.sections.${section.id}.heading`) }}</h2>
        <p v-for="paragraph in section.paragraphs" :key="paragraph">
          {{ t(`about.sections.${section.id}.${paragraph}`) }}
        </p>
      </section>
    </div>
  </div>
</template>
