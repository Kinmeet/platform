<script setup lang="ts">
// The notice at the top of a draft page that a signed-in admin is reading (useDraftPreview).
// Its colours come from the site's notice style (app.config.ts, #368).
const { t } = useI18n()
</script>

<template>
  <UAlert
    class="draft-notice w-auto"
    color="warning"
    variant="subtle"
    :title="t('draft_preview.title')"
    :description="t('draft_preview.body')"
  />
</template>
