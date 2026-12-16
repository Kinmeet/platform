<script setup lang="ts">
// The notice at the top of a draft page that a signed-in admin is reading (useDraftPreview).
// Warning alerts use bark text (app/assets/css/nuxt-ui-theme.css), which passes on cream.
const { t } = useI18n()
</script>

<template>
  <UAlert
    color="warning"
    variant="subtle"
    :title="t('draft_preview.title')"
    :description="t('draft_preview.body')"
  />
</template>
