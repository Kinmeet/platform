<script setup lang="ts">
// Hands the builder's draft to the panels inside it (APP-13, #216). The builder page draws this
// only while a draft is loaded, and draws it afresh after reloading someone else's version, so
// every panel gets the whole draft for as long as it is on the page, never a half-loaded one.
const props = defineProps<{ draft: FormDraft }>()
provide(FORM_DRAFT, props.draft)
</script>

<template>
  <slot />
</template>
