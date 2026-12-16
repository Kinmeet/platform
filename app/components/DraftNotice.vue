<script setup lang="ts">
// The notice at the top of a draft page that a signed-in admin is reading (useDraftPreview).
const { t } = useI18n()
</script>

<template>
  <UAlert
    class="draft-notice"
    color="warning"
    variant="subtle"
    :title="t('draft_preview.title')"
    :description="t('draft_preview.body')"
  />
</template>
