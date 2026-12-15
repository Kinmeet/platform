<script setup lang="ts">
// Hands the builder's draft to the panels inside it (APP-13, #216). The builder page draws this
// only while a draft is loaded, keyed by which draft it is, so a new draft draws it and its panels
// afresh: every panel gets the whole draft for as long as it is on the page, never a half-loaded
// one, and never an earlier one.
const props = defineProps<{ draft: FormDraft }>()
provide(FORM_DRAFT, props.draft)
</script>

<template>
  <slot />
</template>
