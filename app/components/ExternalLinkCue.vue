<script setup lang="ts">
// Put inside a link that leaves the site (A26): an icon to see, and words a screen reader reads as
// part of the link's name, so nobody is surprised to land somewhere else.
const { t } = useI18n()
</script>

<template>
  <UIcon name="i-lucide-external-link" class="external-link-cue" aria-hidden="true" />
  <span class="sr-only">{{ t('site.footer.external') }}</span>
</template>
