<script setup lang="ts">
// A question's name as its label or legend shows it: the author's words in their language, then
// "(optional)" in ours where an answer isn't needed. Required questions carry no mark at all; their
// controls say so to screen readers (B26, the founder, 18 December 2026).
defineProps<{ text: string; lang?: string; optional?: boolean }>()
</script>

<template>
  <i18n-t v-if="optional" keypath="forms.fill.optional_label" tag="span" scope="global">
    <template #label>
      <span :lang="lang">{{ text }}</span>
    </template>
  </i18n-t>
  <span v-else :lang="lang">{{ text }}</span>
</template>
