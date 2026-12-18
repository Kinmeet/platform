<script setup lang="ts">
// Put inside a link that leaves the site (A26): an icon to see, and words a screen reader reads as
// part of the link's name, so nobody is surprised to land somewhere else.
const { t } = useI18n()
</script>

<template>
  <UIcon name="i-lucide-external-link" class="external-link-cue" aria-hidden="true" />
  <!-- A leading space, so no screen reader runs the link's words into these. -->
  <span class="sr-only">{{ ` ${t('site.external_link')}` }}</span>
</template>
